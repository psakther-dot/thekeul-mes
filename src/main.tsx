/// <reference types="vite/client" />
import React,{useEffect,useMemo,useRef,useState} from 'react';
import{createRoot}from'react-dom/client';
import{createClient}from'@supabase/supabase-js';
import './style.css';
import FieldWorkOrder from './FieldWorkOrder';
import CalendarPage from './CalendarPage';
import ProductionApproval from './ProductionApproval';
import WorkQueue,{instructSalesOrders} from './WorkQueue';
import Alarm from './AlarmBell';
import TaskBoard from './TaskBoard';
import {alarmChanged,openTaskDialog,type AlarmTarget} from './alarm';
import PwaShell,{openInstall} from './PwaShell';
import AccountView,{type ViewUser} from './AccountView';
import {installPwa,netFetch,usePwa} from './pwa';
import QrScan from './QrScan';
import {printOrderSheet} from './orderPrint';
import {installPush,leave,onPushOpen,peekPush,takePush} from './push';
import PushSettings from './PushSettings';
// 2026-12-14 개발 방향 변경: 공정 등록·공정 실적 폐지. 작업대기 → 작업지시(공정 없음) → 작업지시서에서 출하팀이 품목 완료 체크.
// 공정 기반 화면(현장 실적 입력·생산일보·생산현황·외주·공정 설정)은 숨김만 하고 코드는 둔다. 되돌리려면 true.
const STAGE_MODE=false;
import './unissuedOrders.css';
import ProductionDaily from './ProductionDaily';
import OrderEditor from './OrderEditor';
import ManagerPills,{managerLabel,managerMatch,managerOf,type ManagerFilter,type ManagerPick} from './ManagerPills';
import UnissuedDetail from './UnissuedDetail';
import {useOrderStock,StockCell,shareStock} from './orderStock';
import {unitWon,useLinePrices,vatOf,won} from './orderPrices';
import OrderInfoCards from './OrderInfoCards';
import StockBoard,{StockInstructDialog} from './StockBoard';
import StockItemMaster from './StockItemMaster';
import PurchaseBoard,{PurchaseRequestDialog,PurchaseTags,usePurchaseTags,usePurchaseNavCounts,useOrderPurchases,OrderPurchaseChip,StockPurchaseDialog} from './Purchase';
import {isShipCode} from './shipCode';
import ProcessSettings from './ProcessSettings';
import {loadMyWorkstations} from './workstations';
import OutsourceBoard from './OutsourceBoard';
import ProductionStatus from './ProductionStatus';
import InsightsBoard from './InsightsBoard';
import FinishBoard from './FinishBoard';
import FinishShipWarning,{finishShipIssues,type FinishShipIssue} from './FinishShipWarning';
import './orderLookup.css';
import './navOrder.css';
import './dispatchList.css';
import DispatchBoard from './Dispatch';
import type {DispatchRequest} from './dispatchTypes';
import './mobile.css';
import './pageScale.css'; // 메뉴별 글자 크기·여백을 발주서 조회 기준으로(2026-12-22)
import type {FieldActors,WorkActor} from './FieldWorkOrder';
import SalesOrderPage from './SalesOrderPage';
import EcountOrderImport from './EcountOrderImport';
import AttachmentPanel from './AttachmentPanel';
import UserAccounts from './UserAccounts';
import {ymdOf,POWDER_PLACE,dayWord,isCarry,methodClass,methodName,type DispatchMethod} from './dispatchTypes';
import SalesHandoff,{useSalesTodo} from './SalesHandoff';
import {permsOf,loginEmail,type Perm} from './perms';
import {buildSaleOrderPreview} from './ecountSaleOrder';
import {PhoneBack,PhoneFilter,PhoneHeadRight,PhoneHome,PhoneNav,PhoneSearch,DEPT_HOME,phoneHit,usePhone,usePhoneQuery} from './phone';
import type {ReadyOrder,SalesHome} from './PhoneDept';
import PhoneStockIn from './PhoneStockIn';
import {useBackLayer,BackButton,closeAllLayers} from './backNav';
import {installTouchGuard} from './touchGuard';
import {useProcesses,loadProcesses,processNames,leafProcesses} from './processes';
installTouchGuard();installPush();installPwa();
// 구매 하위 메뉴(2026-12-23 사용자 선택 시안 A, docs/mockup/purchase-more.html)
const PURCHASE_SUBS=['purchase_po','purchase_vendor','purchase_stats'];
import {navLayout,navFlat,groupOf,loadClosed,saveClosed} from './navMenu';
import { BellRing, Download,Plus,UserRound, UserCog, LayoutDashboard, ClipboardList, ClipboardCheck, Truck, CalendarDays, Factory, FilePlus2, ClipboardPaste, ListChecks, NotebookText, Printer, Table2, ChevronDown, BarChart3, ArrowLeftRight, Gauge, MoreHorizontal, Pencil, Clock, ArrowUpDown, PaintBucket, Boxes, Tags, ShoppingCart, FileText, Building2, TrendingUp, Receipt } from 'lucide-react';
const runtimeConfig=(window as Window & {THEKEUL_MES_CONFIG?:{supabaseUrl?:string;supabasePublishableKey?:string}}).THEKEUL_MES_CONFIG;
const url=import.meta.env.VITE_SUPABASE_URL||runtimeConfig?.supabaseUrl||'';
const key=import.meta.env.VITE_SUPABASE_ANON_KEY||runtimeConfig?.supabasePublishableKey||'';
const db=url&&key?createClient(url,key,{global:{fetch:netFetch}}):null;
// 목록을 불러오지 못했을 때의 안내. 다시 불러오면 저절로 지운다
const LOAD_FAIL='데이터 조회 실패: ';
const LOGIN_LOST='로그인 연결이 잠깐 끊겨 다시 연결하는 중입니다. 1~2분 지나도 그대로면 로그아웃 후 다시 로그인해 주세요.';
// 개발 서버(npm run dev) 전용 빠른 로그인. 계정은 .env.local의 VITE_DEV_QUICK_LOGIN("이름|이메일|비밀번호;...")에서만 읽는다.
// import.meta.env.DEV가 false인 운영 빌드에서는 이 값과 기능이 통째로 빠지고 기존 로그인 창이 그대로 나온다.
type DevLogin={label:string;email:string;password:string};
const devQuickLogins:DevLogin[]=import.meta.env.DEV?String(import.meta.env.VITE_DEV_QUICK_LOGIN||'').split(';').map(x=>x.split('|')).filter(x=>x.length===3&&!!x[1].trim()&&!!x[2]).map(([label,email,password])=>({label:label.trim()||email.trim(),email:email.trim(),password})):[];
const devLoginKey='mes-dev-login';
const devSavedLogin=()=>{try{const e=localStorage.getItem(devLoginKey);return devQuickLogins.find(a=>a.email===e);}catch{return undefined;}};
async function devSignIn(a:DevLogin){if(!db)return 'DB 연결 없음';try{localStorage.setItem(devLoginKey,a.email);}catch{/* 선택 사항 */}const{error}=await db.auth.signInWithPassword({email:a.email,password:a.password});return error?error.message:'';}
// 2026-11-23 → 11-23(월): 연도 생략, 요일 표시
const shortDate=(date?:string|null)=>{
 const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(date||'');
 if(!m)return date||'';
 return `${m[2]}-${m[3]}(${'일월화수목금토'[new Date(Number(m[1]),Number(m[2])-1,Number(m[3])).getDay()]})`;
};
type Profile={user_id:string;role:'admin'|'sales'|'production'|'worker'|'staff';perms?:string[]|null;dept?:string|null;active?:boolean;stage:string|null;display_name:string};
type Order={special_note?:string;order_remark?:string;customer_contact?:string;our_contact?:string;freight_terms?:string;site_address?:string;id:string;order_no:string;customer:string;project:string;due_date:string|null;shipment_status?:'in_progress'|'shipped'};
type Line={item_weight?:string;item_note?:string;id:string;order_id:string;line_no:number;item_name:string;spec:string;thickness:string;treatment:string;order_qty:number;order_unit:string;production_unit:string;factor:number};
type Stage={line_id:string;stage:string;sort_order:number};
type Entry={line_id:string;stage:string;qty:number};
type UnissuedRow={id:string;order_no:string;customer:string;project:string;po:string;order_date:string;due:string;line_count:number;items:{name:string|null;spec:string|null}[];queued_at:string|null;draft?:boolean;drafted_at?:string|null;cancelled_at?:string|null;our_contact?:string|null;issued?:Order/* 작업지시된 뒤 취소한 발주서(mes_order_cancellations) */};
// 발주서 조회의 진행도(2026-12-16 사용자 요청): 작업지시 전 / 진행중 / 출고가능 / 완료 / 임시저장 / 취소
type LookupSort='no'|'due'|'due_desc';
const lookupSorts:Record<LookupSort,string>={no:'발주번호순',due:'납기 빠른순',due_desc:'납기 늦은순'};
type LookupState='waiting'|'in_progress'|'ready'|'shipped'|'draft'|'cancelled';
const lookupStateName:Record<LookupState,string>={waiting:'작업지시 전',in_progress:'진행중',ready:'출고가능',shipped:'완료',draft:'임시저장',cancelled:'취소'};
type Correction={id:string;line_id:string;stage:string;qty:number;reason:string;created_at:string;created_by:string};

function App(){
 // 공정 이름·순서는 공정 마스터(DB mes_processes)에서. 표가 없으면 기존 6개
 const allProcesses=useProcesses();
 const stageNames=useMemo(()=>processNames(allProcesses),[allProcesses]);
 const[ecountPreviewOrderId,setEcountPreviewOrderId]=useState('');
 const[ecountPreviewCustomerCode,setEcountPreviewCustomerCode]=useState('');
 const[ecountPreviewWarehouseCode,setEcountPreviewWarehouseCode]=useState('');
 const[ecountPreviewProductCodes,setEcountPreviewProductCodes]=useState('');
 const[ecountPreviewResult,setEcountPreviewResult]=useState('');
 const generateEcountPreview=()=>{
  const order=orders.find(o=>o.id===ecountPreviewOrderId);
  if(!order){setEcountPreviewResult('발주서를 선택하세요.');return;}
  const orderLines=lines.filter(l=>l.order_id===order.id).sort((a,b)=>a.line_no-b.line_no);
  const productCodes=ecountPreviewProductCodes.split(/\r?\n/).map(x=>x.trim());
  const result=buildSaleOrderPreview({order,lines:orderLines,customerCode:ecountPreviewCustomerCode,warehouseCode:ecountPreviewWarehouseCode,productCodes});
  setEcountPreviewResult(result.errors.length?'전송 불가 · '+result.errors.join(' / '):'전송 가능 형식(실제 전송 안 함)\n'+JSON.stringify(result.payload,null,2));
 };
 const[ecountZoneBusy,setEcountZoneBusy]=useState(false);
 const[ecountZoneResult,setEcountZoneResult]=useState('');
 const checkEcountZone=async()=>{
  if(!db||profile?.role!=='admin')return;
  setEcountZoneBusy(true);setEcountZoneResult('');
  try{
   const {data,error}=await db.functions.invoke('ecount-zone');
   if(error)throw error;
   if(!data?.ok)throw new Error(data?.message||'ZONE 조회에 실패했습니다.');
   setEcountZoneResult(`확인된 ZONE: ${data.zone} / DOMAIN: ${data.domain}`);
  }catch(e:any){setEcountZoneResult('조회 실패: '+(e?.message||'알 수 없는 오류')+' (반복 실행하지 말고 관리자에게 문의하세요)')}
  finally{setEcountZoneBusy(false)}
 };
 const[ecountLoginBusy,setEcountLoginBusy]=useState(false);
 const[ecountLoginStatus,setEcountLoginStatus]=useState<{enabled:boolean;guard:{gate:string;attempts:number;allowed_attempts:number};history:Array<{outcome:string;api_status:string|null;api_error_code:string|null;upstream_http_status:number|null}>}|null>(null);
 const[ecountLoginMessage,setEcountLoginMessage]=useState('');
 const[ecountLoginConfirm,setEcountLoginConfirm]=useState(false);
 const checkEcountLoginStatus=async()=>{
  if(!db||profile?.role!=='admin'||ecountLoginBusy)return;
  setEcountLoginBusy(true);setEcountLoginMessage('');setEcountLoginConfirm(false);
  try{
   const {data,error}=await db.functions.invoke('ecount-login',{body:{action:'status'}});
   if(error||!data?.ok)throw new Error(data?.message||error?.message||'상태 조회 실패');
   setEcountLoginStatus(data);
   setEcountLoginMessage('로그인 보호장치 상태를 조회했습니다. 이카운트 API 호출 없음.');
  }catch(e:any){setEcountLoginMessage('상태 조회 실패: '+(e?.message||'알 수 없는 오류'));setEcountLoginStatus(null)}
  finally{setEcountLoginBusy(false)}
 };
 const runEcountLoginOnce=async()=>{
  if(!db||profile?.role!=='admin'||ecountLoginBusy||!ecountLoginConfirm||!ecountLoginStatus?.enabled||ecountLoginStatus.guard.gate!=='armed'||ecountLoginStatus.guard.attempts>=ecountLoginStatus.guard.allowed_attempts)return;
  setEcountLoginBusy(true);setEcountLoginConfirm(false);setEcountLoginMessage('로그인 인증을 1회 요청 중입니다. 결과와 관계없이 재시도하지 마세요.');
  try{
   const {data,error}=await db.functions.invoke('ecount-login',{body:{action:'login'}});
   if(error){
    const response=error?.context;
    let serverMessage='';
    if(response&&typeof response.json==='function'){try{const payload=await response.json();serverMessage=payload?.message||''}catch{}}
    throw new Error(serverMessage||error.message||'로그인 API 호출 실패');
   }
   setEcountLoginMessage(data?.ok?'로그인 인증 성공. 세션 ID는 저장하지 않았습니다.':'로그인 진단 실패: '+(data?.message||'오류 기록을 확인하세요.'));
  }catch(e:any){setEcountLoginMessage('로그인 진단 종료: '+(e?.message||'알 수 없는 오류')+' · 재시도하지 마세요.')}
  finally{setEcountLoginBusy(false);setEcountLoginStatus(null)}
 };
 const[sidebarCollapsed,setSidebarCollapsed]=useState(false);
 // 왼쪽 메뉴 "더보기" 펼침 상태(이 브라우저에 기억)
 const[navMoreOpen,setNavMoreOpen]=useState(()=>{try{return localStorage.getItem('mes-nav-more')==='1'}catch{return false}});
 const[navClosed,setNavClosed]=useState<string[]>(loadClosed);
 // 좁은 화면(850px 이하, 세로 태블릿): 메뉴는 기본 아이콘만, 펼치면 화면 위에 덮어 표시
 const[sidebarOverlay,setSidebarOverlay]=useState(false);
 const[narrow,setNarrow]=useState(()=>window.matchMedia('(max-width:850px)').matches);
 useEffect(()=>{const mq=window.matchMedia('(max-width:850px)');const on=()=>{setNarrow(mq.matches);if(!mq.matches)setSidebarOverlay(false)};mq.addEventListener('change',on);window.addEventListener('resize',on);return()=>{mq.removeEventListener('change',on);window.removeEventListener('resize',on)}},[]);
 const narrowNav=()=>narrow;
 useBackLayer(sidebarOverlay,()=>setSidebarOverlay(false));
 const refreshRequestId=useRef(0);
 const[session,setSession]=useState<any>(null),[realProfile,setProfile]=useState<Profile|null>(null),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[message,setMessage]=useState('');
 // 개발 전용 권한 미리보기: npm run dev에서만 보이고 운영 빌드에서는 빠진다. 화면 표시만 바뀌고 DB 권한은 실제 계정 그대로다.
 const [devRole,setDevRoleState]=useState<''|'sales'|'production'|'worker'>(()=>{if(!import.meta.env.DEV)return '';try{const v=localStorage.getItem('mes-dev-role');return v==='sales'||v==='production'||v==='worker'?v:'';}catch{return '';}});
 const [devStage,setDevStageState]=useState(()=>{try{return localStorage.getItem('mes-dev-stage')||'cut';}catch{return 'cut';}});
 const setDevRole=(v:''|'sales'|'production'|'worker')=>{setDevRoleState(v);try{localStorage.setItem('mes-dev-role',v);}catch{/* 선택 사항 */}};
 const setDevStage=(v:string)=>{setDevStageState(v);try{localStorage.setItem('mes-dev-stage',v);}catch{/* 선택 사항 */}};
 // 관리자가 고른 직원 화면으로 보기(AccountView.tsx). 화면만 바뀌고 DB 접속은 관리자 그대로라 user_id는 바꾸지 않는다
 const[viewPick,setViewPick]=useState<ViewUser|null>(null),[viewOpen,setViewOpen]=useState(false);const canView=realProfile?.role==='admin',viewUser=canView?viewPick:null;
 useEffect(()=>{setViewPick(null);setViewOpen(false);},[realProfile?.user_id]);
 const devPreview=import.meta.env.DEV&&realProfile?.role==='admin'&&!!devRole&&!viewUser;
 const profile:Profile|null=realProfile&&viewUser?{...realProfile,role:viewUser.role as Profile['role'],perms:viewUser.perms,dept:viewUser.dept,display_name:viewUser.name}:realProfile&&devPreview?{...realProfile,role:devRole as Profile['role'],perms:null,stage:devRole==='worker'?devStage:realProfile.stage}:realProfile;
 const[allOrders,setOrders]=useState<Order[]>([]),[allLines,setLines]=useState<Line[]>([]),[stages,setStages]=useState<Stage[]>([]),[entries,setEntries]=useState<Entry[]>([]),[corrections,setCorrections]=useState<Correction[]>([]);
 // 발주 취소된 작업지시서(order_id → 취소 시각). orders·lines에는 취소된 것을 빼서 모든 화면에서 안 보이게 하고, 발주서 조회의 취소 탭과 출고요청 내역만 allOrders·allLines를 쓴다(2026-12-16)
 const[cancellations,setCancellations]=useState<Record<string,string>>({});
 // 재고관리(2026-12-18): 작업지시 때 재고에서 쓰기로 한 수량(품목 id → 수량, 작업지시서 수량 칸에 표시). 작업지시 확인 창
 const[stockUseMap,setStockUseMap]=useState<Record<string,number>>({});
 // 품목관리(재고관리 하위 메뉴): 재고관리 화면의 "품목 정보 수정"에서 넘어올 때 열 품목
 const[stockMasterFocus,setStockMasterFocus]=useState<string|null>(null);
 const[instructDlg,setInstructDlg]=useState<{targets:{id:string;order_no:string;customer?:string}[];skipped:number}|null>(null);
 const orders=useMemo(()=>allOrders.filter(o=>!cancellations[o.id]),[allOrders,cancellations]);
 const lines=useMemo(()=>{const off=new Set(allOrders.filter(o=>cancellations[o.id]).map(o=>o.id));return off.size?allLines.filter(l=>!off.has(l.order_id)):allLines;},[allOrders,allLines,cancellations]);
 const[openedOrder,setOpenedOrder]=useState<string|null>(null),[orderFilter,setOrderFilter]=useState('all');
 const[lookupDateFrom,setLookupDateFrom]=useState(''),[lookupDateTo,setLookupDateTo]=useState(''),[lookupPeriodOpen,setLookupPeriodOpen]=useState(false);
 const[lookupOrderNo,setLookupOrderNo]=useState(''),[lookupCustomer,setLookupCustomer]=useState(''),[lookupProject,setLookupProject]=useState(''),[lookupItem,setLookupItem]=useState(''),[lookupOpen,setLookupOpen]=useState<string|null>(null);
 const[lookupStageDetails,setLookupStageDetails]=useState<Record<string,boolean>>({});

 const[dispatches,setDispatches]=useState<DispatchRequest[]>([]);
 // 출고관리 화면은 src/Dispatch.tsx(2026-12-23 시안 dispatch-more A). dispatchStart = 대시보드에서 누른 칸으로 걸러 열기
 const[dispatchStart,setDispatchStart]=useState('');
 const[dispatchSelected,setDispatchSelected]=useState<Record<string,boolean>>({});
 const[dispatchQty,setDispatchQty]=useState<Record<string,string>>({});
 // 발주서 상세 팝업을 닫거나 다른 발주서를 열면 팝업에서 체크한 품목·출고요청 수량을 비운다(2026-12-15 사용자 요청: 뭘 체크했는지 기억 못 함)
 useEffect(()=>{setDispatchSelected({});setDispatchQty({});},[lookupOpen]);
 // 발주서 조회 팝업 "재고" 칸(2026-12-21 시안 B): 작업지시된 발주서 팝업을 열면 품목별 재고를 불러온다
 // 발주서 조회 팝업 금액(시안 C): 단가 볼 권한이 있을 때만 값이 오고, "₩ 금액 보기"를 눌러야 칸이 펼쳐짐
 const[lookupMoney,setLookupMoney]=useState(false);
 useEffect(()=>{setLookupMoney(false);},[lookupOpen]);
 const lookupOpen_=lookupOpen&&!String(lookupOpen).startsWith('u:')?String(lookupOpen):'';
 const[priceKey,setPriceKey]=useState(0);/* 단가를 저장하면 금액 보기도 새로 */const lookupPrices=useLinePrices(db,lookupOpen_?lines.filter(l=>l.order_id===lookupOpen_).map(l=>l.id):[],priceKey);
 const lookupStock=useOrderStock(db,lookupOpen&&!String(lookupOpen).startsWith('u:')?String(lookupOpen):null,stockUseMap);
 // 구매요청(2026-12-22 사용자 선택 시안 A, docs/mockup/purchase-request.html): 팝업 번호 칸으로 고른 품목 → [구매요청] 확인 창. 품목명 밑 구매 꼬리표
 const[purchaseOpen,setPurchaseOpen]=useState(false),[purchaseKey,setPurchaseKey]=useState(0);
 const lookupPurchases=usePurchaseTags(db,lookupOpen&&!String(lookupOpen).startsWith('u:')?String(lookupOpen):null,purchaseKey);
 useEffect(()=>{setPurchaseOpen(false);},[lookupOpen]);
 const[dispatchModal,setDispatchModal]=useState(false),[dispatchMethod,setDispatchMethod]=useState<DispatchMethod>('vehicle');/* 분체사업부 입고를 고르면 장소를 채우고, 다른 방식으로 바꾸면 적어 둔 주소로 돌아감 */const dispatchAddrKeep=useRef<[string,string]>(['','']);const pickDispatchMethod=(m:DispatchMethod)=>{if(m===dispatchMethod)return;if(m==='powder'){dispatchAddrKeep.current=[dispatchAddress,dispatchAddressFrom];setDispatchAddress(POWDER_PLACE);setDispatchAddressFrom('');}else if(dispatchMethod==='powder'){setDispatchAddress(dispatchAddrKeep.current[0]);setDispatchAddressFrom(dispatchAddrKeep.current[1]);}setDispatchMethod(m);};
 const[dispatchParcel,setDispatchParcel]=useState('현불택배'),[dispatchAddress,setDispatchAddress]=useState(''),[dispatchUnload,setDispatchUnload]=useState(''),[dispatchUnloadType,setDispatchUnloadType]=useState<''|'당착'|'야상'>(''),[dispatchAddressFrom,setDispatchAddressFrom]=useState(''),[dispatchSender,setDispatchSender]=useState(''),[dispatchRecipient,setDispatchRecipient]=useState('');
 const[dispatchSaving,setDispatchSaving]=useState(false);
 const[dispatchHandler,setDispatchHandler]=useState(false);
 useEffect(()=>{if(!db||!session?.user?.id){setDispatchHandler(false);return;}db.from('dispatch_handlers').select('user_id').eq('user_id',session.user.id).maybeSingle().then(({data,error})=>{setDispatchHandler(!error&&!!data)});},[session?.user?.id]);
 // 계정별 권한(2026-12-27 사용자계정 관리, src/perms.ts). 예전 직책 계정은 직책대로
 const perms=useMemo(()=>permsOf(profile,dispatchHandler),[profile?.user_id,profile?.role,profile?.perms,dispatchHandler]);// eslint-disable-line react-hooks/exhaustive-deps
 const can=(p:Perm)=>perms.has(p);
 const lookupOpenHasPrices=can('order.price');/* 단가가 없어도 단추는 보이고 칸은 비워 둔다(2026-12-27 사용자 요청) */
 const canProcessDispatch=can('dispatch.handle');
 const[dispatchRequestMode,setDispatchRequestMode]=useState<'new'|'add'>('new');
 const[dispatchTargetId,setDispatchTargetId]=useState('');
 const requestedQty=(id:string)=>dispatches.filter(d=>!['cancelled','rejected'].includes(d.status)).flatMap(d=>d.dispatch_request_items||[]).filter(i=>i.line_id===id).reduce((n,i)=>n+Number(i.qty),0);
 const availableQty=(l:Line)=>Math.max(0,Number(l.order_qty)-requestedQty(l.id));
 const[shipmentSelected,setShipmentSelected]=useState<Record<string,boolean>>({});
 // 출고요청 대상: 펼친 발주서에서 고른 품목, 없으면 목록에서 번호로 고른 발주서의 출고 가능한 품목 전체
 const lineChosen=lines.filter(l=>dispatchSelected[l.id]&&availableQty(l)>0);
 const chosenLines=lineChosen.length?lineChosen:lines.filter(l=>shipmentSelected[l.order_id]&&availableQty(l)>0);
 const chosenCount=chosenLines.length;
 // 출고요청 창 열기(목록 위 버튼·발주서 상세 팝업 버튼 공통). 완료 안 된 품목이 있으면 한 번 더 묻는다.
 const openDispatchModal=(ls:Line[])=>{setDispatchMethod('vehicle');const addr=[...new Set(ls.map(l=>(allOrders.find(o=>o.id===l.order_id)?.site_address||'').trim()).filter(Boolean))];setDispatchAddress(addr.join(' / '));setDispatchAddressFrom(addr.length?(addr.length>1?'발주서 현장 주소 '+addr.length+'곳을 불러왔습니다':'발주서 현장 주소를 불러왔습니다'):'발주서에 현장 주소가 없습니다');setDispatchModal(true)};
 // 후처리 업체에 나가 있거나 안 보낸 품목은 막지 않고 알려 준다(2026-12-27 시안 finish-gaps)
 const[finishWarn,setFinishWarn]=useState<FinishShipIssue<Line>[]|null>(null);const finishAsking=useRef(false);
 const openDispatchRequest=async()=>{const notReady=chosenLines.filter(l=>!shipState(l).ready);if(notReady.length&&!window.confirm(`${STAGE_MODE?'준비되지':'완료되지'} 않은 품목이 ${notReady.length}개 있습니다.\n\n${notReady.slice(0,8).map(l=>`- ${l.line_no}번 ${l.item_name}: ${shipState(l).text}`).join('\n')}${notReady.length>8?`\n외 ${notReady.length-8}개`:''}\n\n그래도 출고요청할까요?`))return;if(!db||finishAsking.current)return;finishAsking.current=true;try{const {data,error}=await db.rpc('list_mes_finish');const issues=error?[]:finishShipIssues(data,chosenLines,l=>requestedQty(l.id)+Number(dispatchQty[l.id]??availableQty(l)));if(error)setMessage('후처리 상태를 확인하지 못했습니다. 업체에 나가 있는 품목이 없는지 직접 확인하세요.');if(issues.length)setFinishWarn(issues);else openDispatchModal(chosenLines);}finally{finishAsking.current=false;}};
 const[myAsk,setMyAsk]=useState(0);useEffect(()=>{if(myAsk)void openDispatchRequest();},[myAsk]);// eslint-disable-line react-hooks/exhaustive-deps
 function setOrderDispatchSelected(o:Order,checked:boolean){setDispatchSelected(prev=>({...prev,...Object.fromEntries(lines.filter(l=>l.order_id===o.id).map(l=>[l.id,checked&&availableQty(l)>0]))}));}
 async function sendDispatchRequest(){
  if(!db||!canChangeShipment||dispatchSaving)return;
  const items=chosenLines.map(l=>({line_id:l.id,qty:Number(dispatchQty[l.id]??availableQty(l))}));
  if(!items.length){setMessage('출고요청 품목을 선택하세요.');return;}
  if(items.some(i=>!Number.isFinite(i.qty)||i.qty<=0||i.qty>availableQty(lines.find(l=>l.id===i.line_id)!))){setMessage('출고수량을 확인하세요. 요청 가능 수량을 초과할 수 없습니다.');return;}
  if(dispatchRequestMode==='new'&&isCarry(dispatchMethod)&&dispatchUnload&&!Number.isFinite(new Date(dispatchUnload).getTime())){setMessage('하차일시를 올바르게 입력하세요.');return;}
  if(dispatchRequestMode==='add'&&!dispatches.some(d=>d.id===dispatchTargetId&&d.status==='requested')){setMessage('추가할 기존 출고요청을 선택하세요.');return;}
  if(dispatchRequestMode==='new'&&dispatchMethod==='vehicle'&&!dispatchUnloadType){setMessage('배차출고는 도착 구분(당착/야상)을 고르세요.');return;}
  if(dispatchRequestMode==='new'&&(!dispatchAddress.trim()||(isCarry(dispatchMethod)&&!dispatchUnload)||(dispatchMethod==='parcel'&&(!dispatchSender.trim()||!dispatchRecipient.trim())))){setMessage('배송방식에 필요한 정보를 모두 입력하세요.');return;}
  setDispatchSaving(true);
  try{
   const {error}=dispatchRequestMode==='add' ? await db.rpc('add_to_dispatch_request',{p_request_id:dispatchTargetId,p_items:items}) : await db.rpc('create_dispatch_request',{p_method:dispatchMethod,p_parcel_type:dispatchMethod==='parcel'?dispatchParcel:null,p_address:dispatchAddress.trim(),p_unload_at:isCarry(dispatchMethod)?new Date(dispatchUnload).toISOString():null,p_sender_info:dispatchMethod==='parcel'?dispatchSender.trim():null,p_recipient_info:dispatchMethod==='parcel'?dispatchRecipient.trim():null,p_items:items,p_unload_type:dispatchMethod==='vehicle'?dispatchUnloadType||null:null});
   if(error)throw new Error(error.message);
   setDispatchModal(false);setDispatchRequestMode('new');setDispatchTargetId('');setDispatchSelected({});setShipmentSelected({});setDispatchQty({});setDispatchAddress('');setDispatchUnload('');setDispatchUnloadType('');setDispatchAddressFrom('');setDispatchSender('');setDispatchRecipient('');
   setMessage(dispatchRequestMode==='add'?'기존 출고요청에 품목을 추가했습니다.':'신규 출고요청이 등록되었습니다.');await refresh();/* 영업부 폰은 내 발주의 [나갈 것]으로 */if(tab==='my'&&phone){setLookupOpen(null);setDashOrder('');setMyJump(n=>n+1);return;}setDispatchStart('');setTab('dispatch');
  }catch(e){setMessage('출고요청 실패: '+(e as Error).message)}finally{setDispatchSaving(false)}
 }
 const[shipmentView,setShipmentView]=useState<'all'|'in_progress'|'shipped'>('in_progress');
 const[shipmentBusy,setShipmentBusy]=useState(false);
 const[lookupStatusMenuOpen,setLookupStatusMenuOpen]=useState(false);
 const shipmentStatus=(o:Order)=>o.shipment_status==='shipped'?'shipped':'in_progress';
 const[lookupView,setLookupView]=useState<'all'|LookupState>('in_progress');
 const unissuedState=(r:UnissuedRow):LookupState=>r.cancelled_at?'cancelled':r.draft?'draft':'waiting';
 const stateBadge=(state:LookupState,sub:React.ReactNode='',title='')=><span className="mes-order-state-cell" title={title||undefined}><span className={'mes-order-state is-'+state}>{lookupStateName[state]}</span>{sub&&<small>{sub}</small>}</span>;
 const canChangeShipment=can('dispatch.request');
 // 작업지시 전 발주서까지 보기(예전 작업자 계정은 안 됨)
 const canPlanWork=can('order.view')&&profile?.role!=='worker';
 const canInstruct=can('order.instruct'),canEditOrder=can('order.edit'),canBuy=can('purchase.request');
 const canPickOrder=canChangeShipment||canInstruct||canEditOrder||can('admin.delete');
 const canPickLine=canChangeShipment||canBuy;
 const canAttach=(can('order.create')||canEditOrder)&&profile?.role!=='production';
 const isAdminRole=profile?.role==='admin';const canDeleteOrder=can('admin.delete');
 const[unissuedKey,setUnissuedKey]=useState(0);
 // 작업지시 전 발주서(주문서 입력으로 등록, 아직 작업지시 안 됨). 2026-12-15부터 발주서 조회 목록에 함께 섞어서 보여 준다(선택 키 'u:'+id).
 const[unissuedRows,setUnissued]=useState<UnissuedRow[]>([]);
 // + 작업지시된 뒤 취소한 발주서(취소 탭)
 const unissued=useMemo<UnissuedRow[]>(()=>[...unissuedRows,...allOrders.filter(o=>cancellations[o.id]).map(o=>{const ls=allLines.filter(l=>l.order_id===o.id).sort((a,b)=>a.line_no-b.line_no);return {id:o.id,order_no:o.order_no,customer:o.customer||'',project:o.project||'',po:'',order_date:'',due:o.due_date||'',line_count:ls.length,items:ls.map(l=>({name:l.item_name,spec:l.spec})),queued_at:null,cancelled_at:cancellations[o.id],our_contact:o.our_contact,issued:o};})],[unissuedRows,allOrders,allLines,cancellations]);
 // 발주서 조회: 거래처 하나만 보기 / 거래처별로 묶기(작업지시서 조회와 같은 기능, 2026-12-15 사용자 요청). 묶기는 브라우저에 기억
 const[lookupCustomerPick,setLookupCustomerPick]=useState('');
 const[lookupGroupCustomer,setLookupGroupCustomerState]=useState(()=>{try{return localStorage.getItem('mes-lookup-group-customer')==='1';}catch{return false;}});
 const setLookupGroupCustomer=(on:boolean)=>{setLookupGroupCustomerState(on);try{localStorage.setItem('mes-lookup-group-customer',on?'1':'0');}catch{/* 선택 사항 */}};
 // 발주서 조회 정렬(2026-12-16 사용자 요청): 발주번호 최신순 / 납기 빠른순 / 납기 늦은순. 납기 없는 발주서는 항상 맨 뒤. 브라우저에 기억
 const[lookupSort,setLookupSortState]=useState<LookupSort>(()=>{try{const v=localStorage.getItem('mes-lookup-sort');return v==='due'||v==='due_desc'?v:'no';}catch{return 'no';}});
 const setLookupSort=(v:LookupSort)=>{setLookupSortState(v);try{localStorage.setItem('mes-lookup-sort',v);}catch{/* 선택 사항 */}};
 // 담당자별로 보기(2026-12-27 시안 my-orders B): 발주서 조회·작업지시서 조회가 같은 값을 쓴다. 영업부 계정은 "내 것"으로 열리고, 전체/내 것은 계정별로 브라우저에 기억(다른 담당자는 기억 안 함)
 const[managerSel,setManagerSel]=useState<{uid:string;pick:ManagerPick;jump?:boolean}|null>(null);
 const managers=useMemo(()=>{const n=new Map<string,number>();let hasNone=false;for(const c of [...orders.map(o=>o.our_contact),...unissued.map(r=>r.our_contact)]){const m=managerOf(c);if(m)n.set(m,(n.get(m)||0)+1);else hasNone=true;}return {hasNone,names:[...n.keys()].sort((a,b)=>n.get(b)!-n.get(a)!||a.localeCompare(b,'ko'))};},[orders,unissued]);
 const phone=usePhone();const[myAll,setMyAll]=useState<boolean|null>(null),[myJump,setMyJump]=useState(0);
 const viewUid=viewUser?.user_id||profile?.user_id||'';
 const managerFilter:ManagerFilter=(()=>{const uid=viewUid,key='mes-manager-pick:'+uid,mine=managerOf(profile?.display_name),me=managers.names.includes(mine)?mine:'';
  let pick:ManagerPick=profile?.dept==='영업부'?'me':'all';/* 폰의 영업부는 다시 열 때마다 내 것부터(2027-01-02 사용자 요청) */if(!(phone&&profile?.dept==='영업부'))try{const v=localStorage.getItem(key);if(v==='all'||v==='me')pick=v;}catch{/* 선택 사항 */}
  if(managerSel?.uid===uid)pick=managerSel.pick;if(pick==='me'&&!me)pick='all';
  return {...managers,me,pick,setPick:v=>{setManagerSel({uid,pick:v});setShipmentSelected({});setLookupCustomerPick('');if(v==='all'||v==='me')try{localStorage.setItem(key,v);}catch{/* 선택 사항 */}}};})();
 const managerOk=(c?:string|null)=>managerMatch(managerFilter,c);
 const customerPickOk=(c:string|null|undefined)=>!lookupCustomerPick||(c||'거래처 미등록')===lookupCustomerPick;
 const pq=usePhoneQuery(),lookupHit=(o:Order)=>phoneHit(pq,[o.order_no,o.customer,o.project,...(pq?lines.filter(l=>l.order_id===o.id).flatMap(l=>[l.item_name,l.spec]):[])]);
 const unissuedVisible=()=>{const has=(v:string|null|undefined,q:string)=>String(v||'').toLowerCase().includes(q.trim().toLowerCase());return unissued.filter(r=>phoneHit(pq,[r.order_no,r.customer,r.project,...r.items.flatMap((l:any)=>[l.name,l.item_name,l.spec])])&&customerPickOk(r.customer)&&managerOk(r.our_contact)&&has(r.order_no,lookupOrderNo)&&has(r.customer,lookupCustomer)&&has(r.project,lookupProject)&&(!lookupDateFrom||!!r.due&&r.due>=lookupDateFrom)&&(!lookupDateTo||!!r.due&&r.due<=lookupDateTo)&&(!lookupItem.trim()||r.items.some(i=>has((i.name||'')+' '+(i.spec||''),lookupItem))));};
 // 작업지시 전 발주서 한 줄(행을 누르면 보기 전용 상세 창, UnissuedDetail)
 // 납기일자 아래 지연·여유 표시(2026-12-16 사용자 요청, 시안 A): 지남 빨강 / 오늘~3일 노랑(대시보드 납기임박과 같은 기준) / 그 뒤 초록. 완료·취소·납기 없음은 표시 안 함
 const dueTag=(due?:string|null)=>{const d=due?daysToDue(due):null;if(d===null)return null;return <span className={'mes-due-tag '+(d<0?'is-late':d<=3?'is-soon':'is-ok')}>{d<0?`${-d}일 지연`:d===0?'오늘 납기':`${d}일 남음`}</span>;};
 const unissuedRow=(r:UnissuedRow,index:number,style?:React.CSSProperties)=>{const can=true;const on=can&&!!shipmentSelected['u:'+r.id];const first=r.items[0];const open=lookupOpen==='u:'+r.id;const toggle=()=>{if(open)closeLookup();else setLookupOpen('u:'+r.id);};return <React.Fragment key={'u:'+r.id}><tr onClick={toggle} style={style} className={'mes-lookup-row mes-lookup-row-unissued'+(open?' is-open':'')+(on?' is-selected':'')}>
  <td className="mes-lookup-select-cell" onClick={e=>e.stopPropagation()}><button type="button" className={'mes-order-number-select'+(on?' is-selected':'')} aria-pressed={on} aria-label={`${index+1}번 ${r.order_no} 발주서 ${on?'선택 해제':'선택'}`} title={`${index+1}번 발주서 선택`} disabled={shipmentBusy||!can} onClick={()=>setShipmentSelected(prev=>({...prev,['u:'+r.id]:!prev['u:'+r.id]}))}>{index+1}</button></td>
  <td><button type="button" className="mes-lookup-link mes-lookup-unissued-no" aria-expanded={open} title="품목 상세 펼치기/접기" onClick={e=>{e.stopPropagation();toggle();}}>{r.order_no}</button></td>
  <td>{r.cancelled_at?stateBadge('cancelled','','취소한 발주서입니다('+String(r.cancelled_at).slice(0,10)+'). "취소 해제"하면 다시 진행할 수 있습니다.'):r.draft?stateBadge('draft','','스펙(규격·수량 등)이 확정되지 않아 임시저장한 발주서입니다. 확정되면 "임시저장 해제" 후 작업지시하세요.'+(r.drafted_at?' (임시저장 '+String(r.drafted_at).slice(0,10)+')':'')):stateBadge('waiting')}</td>
  <td className="mes-lookup-customer">{r.customer||'거래처 미등록'}</td><td className="mes-lookup-project" title={r.project||''}>{r.project||'—'}</td>
  <td className="mes-lookup-summary" title={r.items.map(i=>(i.name||'')+' '+(i.spec||'')).join(' / ')}>{first?`${first.name||''}${first.spec?' ['+first.spec+']':''}${r.line_count>1?' 외 '+(r.line_count-1)+'건':''}`:r.line_count?`품목 ${r.line_count}건`:'등록 품목 없음'}</td>
  <td className="mes-lookup-nowrap mes-lookup-due" title={r.due||''}>{shortDate(r.due)||'미정'}{!r.cancelled_at&&dueTag(r.due)}</td>
 </tr>{open&&db&&<tr className="mes-lookup-detail-row"><td colSpan={7} onClick={e=>{if(e.target===e.currentTarget)closeLookup();}}><UnissuedDetail db={db} id={r.id} orderNo={r.order_no} customer={r.customer} project={r.project} due={r.due} state={unissuedState(r)} stateText={lookupStateName[unissuedState(r)]} issued={r.issued} issuedLines={r.issued?allLines.filter(l=>l.order_id===r.id).sort((a,b)=>a.line_no-b.line_no):undefined} shortDate={shortDate} daysToDue={daysToDue} canSeePrice={lookupOpenHasPrices} canEdit={canEditOrder&&!r.cancelled_at} onDirtyChange={d=>{lookupDirty.current=d;}} onChanged={()=>setUnissuedKey(k=>k+1)} onClose={closeLookup}/></td></tr>}</React.Fragment>;};
 const pickedUnissued=()=>unissued.filter(r=>shipmentSelected['u:'+r.id]);
 // 작업지시 전 발주서를 바로 작업지시(임시저장은 빼고). 작업대기 메뉴 없이 발주서 조회에서 처리(2026-12-15)
 async function instructUnissued(){
  if(!db||!canPlanWork||shipmentBusy)return;
  const picked=pickedUnissued().filter(r=>!r.cancelled_at);const targets=picked.filter(r=>!r.draft);
  if(!targets.length){setMessage(picked.length?'임시저장 발주서는 작업지시할 수 없습니다. 스펙을 확정하고 "임시저장 해제" 후 작업지시하세요.':'작업지시할 발주서(작업지시 전)를 선택하세요.');return;}
  // 2026-12-18 재고관리: 확인 창에서 품목마다 재고 사용 / 생산 지시를 나눠 보여 주고, 확인하면 runInstruct
  setInstructDlg({targets:targets.map(r=>({id:r.id,order_no:r.order_no,customer:r.customer||''})),skipped:picked.length-targets.length});
 }
 async function runInstruct(targets:{id:string;order_no:string}[],stockUse:Record<string,number[]>){
  if(!db||shipmentBusy)return;
  setInstructDlg(null);
  setShipmentBusy(true);
  try{
   const {ok,fail}=await instructSalesOrders(db,targets,stockUse);
   setShipmentSelected({});setUnissuedKey(k=>k+1);
   setMessage((ok.length?`작업지시 완료 ${ok.length}건: ${ok.join(', ')}. 작업지시서에 추가되었습니다.`:'')+(fail.length?` 작업지시 못 한 발주서: ${fail.join(', ')}`:''));
   if(ok.length)await refresh();
  }catch(e:any){setMessage('작업지시 실패: '+(e?.message||e));}
  finally{setShipmentBusy(false);}
 }
 // 임시저장 표시/해제(스펙 미확정 발주서). DB: set_mes_orders_draft
 async function setDraft(on:boolean){
  if(!db||!canPlanWork||shipmentBusy)return;
  const targets=pickedUnissued().filter(r=>!r.cancelled_at&&!!r.draft!==on);
  if(!targets.length){setMessage(on?'임시저장할 발주서(작업지시 전)를 선택하세요. 이미 작업지시된 발주서는 작업지시서 조회에서 "작업지시 취소"를 먼저 하세요.':'임시저장을 해제할 발주서를 선택하세요.');return;}
  if(!window.confirm(on?`선택한 발주서 ${targets.length}건을 임시저장으로 표시합니다.\n\n${targets.map(r=>'- '+r.order_no+' '+(r.customer||'')).join('\n')}\n\n스펙(규격·수량 등)이 확정될 때까지 작업지시되지 않습니다. 계속할까요?`:`선택한 발주서 ${targets.length}건의 임시저장을 해제합니다(스펙 확정).\n\n${targets.map(r=>'- '+r.order_no+' '+(r.customer||'')).join('\n')}\n\n해제하면 작업지시할 수 있습니다. 계속할까요?`))return;
  setShipmentBusy(true);
  try{
   const {data,error}=await db.rpc('set_mes_orders_draft',{p_order_ids:targets.map(r=>r.id),p_draft:on});
   if(error)throw new Error(error.message);
   const res=data as {done:string[];failed:{order_no:string;reason:string}[]};
   setShipmentSelected({});setUnissuedKey(k=>k+1);
   setMessage((res.done.length?`${on?'임시저장':'임시저장 해제'} ${res.done.length}건: ${res.done.join(', ')}.`:'')+(res.failed.length?` 처리하지 못한 발주서: ${res.failed.map(x=>x.order_no+'('+x.reason+')').join(', ')}`:''));
  }catch(e:any){setMessage((on?'임시저장':'임시저장 해제')+' 실패: '+(e?.message||e));}
  finally{setShipmentBusy(false);}
 }
 // 발주 취소/취소 해제. 작업지시 전·임시저장은 예전 작업대기의 '삭제(숨김)·되살리기' 기록을, 작업지시된 것(진행중·출고가능)은 cancel_mes_orders를 쓴다.
 // 어느 쪽도 발주서를 지우지 않는다. 작업지시된 것은 출고요청도 함께 취소되고(DB), 이미 출고된 품목이 있으면 취소되지 않는다.
 const cancellableOrders=()=>orders.filter(o=>shipmentSelected[o.id]&&orderState(o)!=='shipped');
 async function setCancelled(on:boolean){
  if(!db||!canPlanWork||shipmentBusy)return;
  const rows=pickedUnissued().filter(r=>!!r.cancelled_at!==on);
  const waiting=rows.filter(r=>!r.issued),issued=on?cancellableOrders():rows.filter(r=>r.issued).map(r=>r.issued!);
  const total=waiting.length+issued.length;
  if(!total){setMessage(on?'취소할 발주서를 선택하세요. 이미 출고완료된 발주서는 취소할 수 없습니다.':'취소를 해제할 발주서를 선택하세요.');return;}
  const ids=new Set(issued.map(o=>o.id));const reqs=on?dispatches.filter(d=>['requested','confirmed'].includes(d.status)&&(d.dispatch_request_items||[]).some(i=>{const l=allLines.find(x=>x.id===i.line_id);return !!l&&ids.has(l.order_id);})).length:0;
  const names=[...waiting.map(r=>'- '+r.order_no+' '+(r.customer||'')+' ('+(on?lookupStateName[unissuedState(r)]:'작업지시 전')+')'),...issued.map(o=>'- '+o.order_no+' '+(o.customer||'')+' ('+(on?lookupStateName[orderState(o)]:'작업지시됨')+')')].join('\n');
  if(!window.confirm(on?`선택한 발주서 ${total}건을 취소합니다.

${names}

${issued.length?`- 작업지시서에서도 빠집니다.
`:''}${reqs?`- 출고요청 ${reqs}건도 함께 취소됩니다(출하팀이 접수한 것 포함).
`:''}- 발주서는 지워지지 않고 "취소" 탭으로 옮겨지며, 나중에 취소를 해제할 수 있습니다.
- 이카운트 주문은 바뀌지 않습니다.

계속할까요?`:`선택한 발주서 ${total}건의 취소를 해제합니다.

${names}
${issued.length?`
- 작업지시됐던 발주서는 작업지시서로 돌아갑니다(완료 체크 포함). 취소된 출고요청은 돌아오지 않으니 다시 요청하세요.
`:''}
계속할까요?`))return;
  setShipmentBusy(true);
  const res:{done:string[];failed:{order_no:string;reason:string}[]}={done:[],failed:[]};let dispatchCancelled=0;let stopped='';
  try{
   if(waiting.length){const {data,error}=await db.rpc(on?'remove_mes_work_queue':'restore_mes_work_queue',{p_order_ids:waiting.map(r=>r.id)});if(error)throw new Error(error.message);const d=data as typeof res;res.done.push(...d.done);res.failed.push(...d.failed);}
   if(issued.length){const {data,error}=await db.rpc(on?'cancel_mes_orders':'restore_mes_orders',{p_order_ids:issued.map(o=>o.id)});if(error)throw new Error(error.message);const d=data as typeof res&{dispatch_cancelled?:number};res.done.push(...d.done);res.failed.push(...d.failed);dispatchCancelled=d.dispatch_cancelled||0;}
  }catch(e:any){stopped=(on?'발주 취소':'취소 해제')+' 실패: '+(e?.message||e);}
  if(res.done.length){setShipmentSelected({});setDispatchSelected({});setUnissuedKey(k=>k+1);await refresh();}
  setMessage([res.done.length?`${on?'발주 취소':'취소 해제'} ${res.done.length}건: ${res.done.join(', ')}.`:'',dispatchCancelled?`출고요청 ${dispatchCancelled}건도 취소했습니다.`:'',res.failed.length?`처리하지 못한 발주서: ${res.failed.map(x=>x.order_no+'('+x.reason+')').join(', ')}`:'',stopped].filter(Boolean).join(' '));
  setShipmentBusy(false);
 }
 // 작업지시 취소: 작업지시서를 작업지시 전으로 되돌림(버튼은 작업지시서 조회에만, DB: return_mes_orders_to_queue). 아직 작업이 시작되지 않은 것만.
 // DB 함수는 완료 체크를 검사하지 않으므로(체크 기록이 함께 지워짐) 완료 체크한 품목이 있으면 여기서 막는다.
 async function returnOrders(picked:Order[]):Promise<boolean>{
  if(!db||!canPlanWork||shipmentBusy)return false;
  if(!picked.length){setMessage('작업지시를 취소할 작업지시서를 선택하세요.');return false;}
  const started=new Set(lines.filter(l=>lineReadyMap[l.id]).map(l=>l.order_id));
  const blocked=picked.filter(o=>started.has(o.id)),targets=picked.filter(o=>!started.has(o.id));
  const blockedText=blocked.length?`완료 체크한 품목이 있어 취소할 수 없는 발주서: ${blocked.map(o=>o.order_no).join(', ')}(작업지시서에서 완료를 먼저 취소하세요)`:'';
  if(!targets.length){setMessage(blockedText);return false;}
  if(!window.confirm(`선택한 발주서 ${targets.length}건의 작업지시를 취소합니다.

${targets.map(o=>'- '+o.order_no+' '+(o.customer||'')).join('\n')}

- 작업지시서에서 빠지고 발주서 조회에 "작업지시 전"으로 표시됩니다(임시저장하거나 다시 작업지시할 수 있습니다).
- 출고요청 등 작업이 이미 시작된 발주서는 취소되지 않습니다.${blocked.length?`
- ${blockedText}`:''}

계속할까요?`))return false;
  setShipmentBusy(true);
  try{
   const {data,error}=await db.rpc('return_mes_orders_to_queue',{p_order_ids:targets.map(o=>o.id)});if(error)throw new Error(error.message);
   const res=data as {done:string[];failed:{order_no:string;reason:string}[]};
   setShipmentSelected({});setUnissuedKey(k=>k+1);
   setMessage([res.done.length?`작업지시 취소 ${res.done.length}건: ${res.done.join(', ')}. 발주서 조회에 "작업지시 전"으로 표시됩니다.`:'',res.failed.length?`취소하지 못한 발주서: ${res.failed.map(f=>f.order_no+'('+f.reason+')').join(', ')}`:'',blockedText].filter(Boolean).join(' '));
   await refresh();
   return true;
  }catch(e:any){setMessage('작업지시 취소 실패: '+(e?.message||e));return false;}
  finally{setShipmentBusy(false);}
 }
 // 관리자: 고른 발주서를 통째로 삭제(작업지시서·주문서 원본·생산 실적 등, DB: admin_delete_mes_orders). 이카운트로는 보내지 않는다.
 const isAdmin=can('admin.delete');/* 통째로 삭제할 수 있는 계정 */
 async function deleteOrders(picked:Order[],sales:UnissuedRow[]=[]):Promise<boolean>{
  if(!db||!isAdmin||shipmentBusy||(!picked.length&&!sales.length))return false;
  if(!window.confirm(`선택한 발주서 ${picked.length+sales.length}건을 삭제합니다.

${[...sales.map(r=>'- '+r.order_no+' '+(r.customer||'')+' ('+lookupStateName[unissuedState(r)]+')'),...picked.map(o=>'- '+o.order_no+' '+(o.customer||''))].join('\n')}

- 작업지시서·주문서 원본·생산 실적·작업대기 기록까지 모두 지워지고 되돌릴 수 없습니다.
- 출고요청·재고 이동·첨부파일이 있는 발주서는 지우지 않습니다.
- 이카운트에 들어간 주문은 이카운트에서 따로 지워야 합니다.

계속할까요?`))return false;
  setShipmentBusy(true);
  try{
   const {data,error}=await db.rpc('admin_delete_mes_orders',{p_sales_ids:sales.filter(r=>!r.issued).map(r=>r.id),p_order_ids:[...picked.map(o=>o.id),...sales.filter(r=>r.issued).map(r=>r.id)]});
   if(error)throw new Error(error.message);
   const res=data as {done:string[];failed:{order_no:string;reason:string}[]};
   setShipmentSelected({});setOpenedOrder(null);setUnissuedKey(k=>k+1);
   setMessage((res.done.length?`삭제 ${res.done.length}건: ${res.done.join(', ')}.`:'')+(res.failed.length?` 삭제하지 못한 발주서: ${res.failed.map(f=>f.order_no+'('+f.reason+')').join(', ')}`:''));
   await refresh();
   return true;
  }catch(e:any){setMessage('삭제 실패: '+(e?.message||e));return false;}
  finally{setShipmentBusy(false);}
 }
 async function changeShipmentStatus(target:'in_progress'|'shipped'){
  if(!db||!canChangeShipment||shipmentBusy)return;
  const ids=orders.filter(o=>shipmentSelected[o.id]).map(o=>o.id);
  if(!ids.length){setMessage('상태를 변경할 발주서를 선택하세요.');return;}
  if(target==='shipped'){await shipDirect(ids);return;}
  // 출고 기록이 있는 발주서는 상태만 바꾸면 기록·재고와 어긋난다 → 출고관리에서 되돌리기
  const recorded=orders.filter(o=>ids.includes(o.id)&&lines.some(l=>l.order_id===o.id&&dispatches.some(d=>d.direct&&d.status==='dispatched'&&d.dispatch_request_items?.some(i=>i.line_id===l.id))));
  if(recorded.length){setMessage(`출고 기록이 있는 발주서는 출고관리에서 [되돌리기]를 누르세요(재고도 같이 돌아옵니다): ${recorded.map(o=>o.order_no).join(', ')}`);return;}
  if(!window.confirm(`${ids.length}개 발주서를 [진행중] 상태로 변경할까요?\n※ 발주서 전체 상태만 변경되며 생산실적과 재고수량은 바뀌지 않습니다.`))return;
  setShipmentBusy(true);
  try{
   const {error}=await db.rpc('bulk_set_order_shipment_status',{p_order_ids:ids,p_status:target});
   if(error)throw new Error(error.message);
   setShipmentSelected({});
   setMessage(`${ids.length}개 발주서를 진행중으로 변경했습니다.`);
   await refresh();
  }catch(e){setMessage('출고상태 변경 실패: '+(e as Error).message)}
  finally{setShipmentBusy(false)}
 }
 // 바로 출고(2026-12-28): 남은 수량만큼 출고 기록을 만들어 출고완료. 출고관리·출고 현황·판매대기·재고에 같이 반영됨
 async function shipDirect(ids:string[]){
  if(!db)return;
  setShipmentBusy(true);
  try{
   const left=lines.filter(l=>ids.includes(l.order_id)&&!isShipCode(l.item_name)&&(shippedQty.get(l.id)||0)<Number(l.order_qty));
   const {data:fin,error:finErr}=await db.rpc('list_mes_finish');
   const issues=finErr?[]:finishShipIssues(fin,left,l=>Number(l.order_qty)),notReady=left.filter(l=>!shipState(l).ready);
   const names=(ls:Line[])=>ls.slice(0,5).map(l=>`- ${orders.find(o=>o.id===l.order_id)?.order_no||''} ${l.item_name}`).join('\n')+(ls.length>5?`\n외 ${ls.length-5}개`:'');
   if(!window.confirm(`${ids.length}개 발주서를 바로 출고완료할까요?\n아직 안 나간 ${left.length}품목이 모두 나간 것으로 기록됩니다.\n\n- 출고관리·출고 현황·판매대기에 올라갑니다.\n- 출고방식·주소는 출고관리의 [확인 필요]를 눌러 넣으세요.\n- 예약된 재고가 빠지고 품목이 완료로 표시됩니다.\n- 잘못 눌렀으면 출고관리에서 [되돌리기]를 누르세요.${notReady.length?`\n\n⚠ 아직 완료 체크 안 된 품목 ${notReady.length}개\n${names(notReady)}`:''}${issues.length?`\n\n⚠ 후처리가 안 끝난 품목 ${issues.length}개\n${names(issues.map(x=>x.l))}`:''}${finErr?'\n\n⚠ 후처리 상태를 확인하지 못했습니다. 업체에 나가 있는 품목이 없는지 확인하세요.':''}`))return;
   const {data,error}=await db.rpc('ship_mes_orders_direct',{p_order_ids:ids});
   if(error)throw new Error(error.message);
   const res=data as {done:{order_no:string}[];failed:{order_no:string;reason:string}[]};
   setShipmentSelected({});
   setMessage((res.done.length?`${res.done.length}개 발주서를 출고완료했습니다. 출고관리에서 [확인 필요]를 눌러 출고방식·주소를 넣으세요.`:'')+(res.failed.length?` 처리하지 못한 발주서: ${res.failed.map(x=>x.order_no+'('+x.reason+')').join(', ')}`:''));
   await refresh();
  }catch(e){setMessage('출고완료 실패: '+(e as Error).message)}
  finally{setShipmentBusy(false)}
 }
 function lookupExportRows(selected:Order[]){
  const rows:string[][]=[['발주번호','거래처명','프로젝트명','납기일자','진행상태','품목번호','품목명','규격','두께','단위','발주수량']];
  for(const o of selected){
   const orderLines=lines.filter(l=>l.order_id===o.id).sort((a,b)=>a.line_no-b.line_no);
   for(const l of orderLines)rows.push([o.order_no,o.customer||'',o.project||'',o.due_date||'',lookupStateName[orderState(o)],String(l.line_no),l.item_name||'',l.spec||'',l.thickness||'',l.order_unit||'',String(l.order_qty)]);
   if(!orderLines.length)rows.push([o.order_no,o.customer||'',o.project||'',o.due_date||'',lookupStateName[orderState(o)],'','','','','','']);
  }
  return rows;
 }
 function exportLookupExcel(selected:Order[]){
  if(!selected.length){setMessage('엑셀로 저장할 발주서를 선택하세요.');return;}
  const csv=lookupExportRows(selected).map(row=>row.map(v=>{const safe=/^[\s]*[=+@-]/.test(String(v))?"'"+String(v):String(v);return '"'+safe.replace(/"/g,'""')+'"';}).join(',')).join('\r\n');
  const blob=new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8;'});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='THEKEUL_발주서조회_'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function printLookupOrders(selected:Order[]){
  if(!selected.length){setMessage('인쇄할 발주서를 선택하세요.');return;}
  const escapeHtml=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c));
  const table=lookupExportRows(selected);
  const html='<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>더클이엔지 발주서 조회 인쇄</title><style>body{font-family:Arial,"Malgun Gothic",sans-serif;padding:22px;color:#183454}h2{margin:0 0 8px}p{font-size:12px;color:#64748b}table{border-collapse:collapse;width:100%;font-size:11px}th,td{border:1px solid #d6e1ee;padding:7px;text-align:left;word-break:break-word}th{background:#edf3fa}@media print{body{padding:0}@page{size:landscape;margin:12mm}}</style></head><body><h2>더클이엔지 발주서 조회</h2><p>선택 발주서 '+selected.length+'건</p><table><thead><tr>'+table[0].map(c=>'<th>'+escapeHtml(c)+'</th>').join('')+'</tr></thead><tbody>'+table.slice(1).map(row=>'<tr>'+row.map(c=>'<td>'+escapeHtml(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table></body></html>';
  const popup=window.open('','_blank');
  if(!popup){setMessage('인쇄 창이 차단되었습니다. 브라우저 팝업을 허용해 주세요.');return;}
  popup.document.open();popup.document.write(html);popup.document.close();popup.focus();popup.print();
 }
 function shipmentControls(list:Order[],lookupMode=false){
  // 발주서 조회는 진행도 탭(lookupView), 전체현황은 예전 출고상태 탭(shipmentView)을 쓴다
  const inView=(o:Order)=>lookupMode?lookupView==='all'||orderState(o)===lookupView:shipmentView==='all'||shipmentStatus(o)===shipmentView;
  const eligible=list.filter(o=>(lookupMode||shipmentView!=='all')&&inView(o));
  const count=eligible.filter(o=>shipmentSelected[o.id]).length;
  const toShipped=lookupMode?lookupView!=='shipped':shipmentView==='in_progress';const viewAll=(lookupMode?lookupView:shipmentView)==='all';/* 품목이 전부 출고돼 완료인 발주서는 진행중으로 되돌릴 수 없다 */const changeCount=eligible.filter(o=>shipmentSelected[o.id]&&(toShipped||shipmentStatus(o)==='shipped')).length;
  const lookupTabs:('all'|LookupState)[]=canPlanWork?['all','waiting','in_progress','ready','shipped','draft','cancelled']:['all','in_progress','ready','shipped'];
  const uElig=lookupMode&&canPlanWork?unissuedVisible().filter(r=>lookupView==='all'||unissuedState(r)===lookupView):[];
  const uCount=uElig.filter(r=>shipmentSelected['u:'+r.id]).length;
  const uPicked=pickedUnissued().filter(r=>!r.cancelled_at);const cancelOnCount=uPicked.length+cancellableOrders().length,cancelOffCount=pickedUnissued().length-uPicked.length;const instructCount=uPicked.filter(r=>!r.draft).length,draftOnCount=instructCount,draftOffCount=uPicked.length-instructCount;
  return <div className="shipment-toolbar">
   {lookupMode?<div className="shipment-subtabs">{lookupTabs.map(v=><button type="button" key={v} className={'shipment-status-pill'+(lookupView===v?' active':'')} onClick={()=>{setLookupView(v);setShipmentSelected({});setOpenedOrder(null)}}>{v==='all'?'전체':lookupStateName[v]} <span className="shipment-pill-count">{orders.filter(o=>managerOk(o.our_contact)&&(v==='all'||orderState(o)===v)).length+(canPlanWork?unissued.filter(r=>managerOk(r.our_contact)&&(v==='all'||unissuedState(r)===v)).length:0)}</span></button>)}</div>
   :<div className="shipment-subtabs">
    <button type="button" className={'shipment-status-pill'+(shipmentView==='in_progress'?' active':'')} onClick={()=>{setShipmentView('in_progress');setShipmentSelected({});setOpenedOrder(null)}}>진행중 <span className="shipment-pill-count">{orders.filter(o=>shipmentStatus(o)==='in_progress').length}</span></button>
    <button type="button" className={'shipment-status-pill'+(shipmentView==='shipped'?' active':'')} onClick={()=>{setShipmentView('shipped');setShipmentSelected({});setOpenedOrder(null)}}>출고완료 <span className="shipment-pill-count">{orders.filter(o=>shipmentStatus(o)==='shipped').length}</span></button>
   </div>}
   {lookupMode&&<PhoneFilter cls="order-lookup mes-lookup-section" active={managerFilter.pick!=='all'}><ManagerPills look="lookup" filter={managerFilter} contacts={[...orders.filter(inView).map(o=>o.our_contact),...(canPlanWork?unissued.filter(r=>lookupView==='all'||unissuedState(r)===lookupView).map(r=>r.our_contact):[])]}/></PhoneFilter>}
   {lookupMode&&(()=>{const counts=new Map<string,number>();for(const o of orders)if(inView(o)&&managerOk(o.our_contact)){const c=o.customer||'거래처 미등록';counts.set(c,(counts.get(c)||0)+1);}if(canPlanWork)for(const r of unissued)if(managerOk(r.our_contact)&&(lookupView==='all'||unissuedState(r)===lookupView)){const c=r.customer||'거래처 미등록';counts.set(c,(counts.get(c)||0)+1);}const names=[...counts.keys()].sort((a,b)=>a.localeCompare(b,'ko'));const total=[...counts.values()].reduce((t,n)=>t+n,0);return <PhoneFilter cls="order-lookup mes-lookup-section" active={!!lookupCustomerPick}><div className="mes-lookup-group-tools">
    <div className="mes-lookup-sort" role="group" aria-label="정렬 방법"><span>정렬</span><div className="shipment-subtabs">{(Object.keys(lookupSorts) as LookupSort[]).map(v=><button type="button" key={v} className={'shipment-status-pill'+(lookupSort===v?' active':'')} aria-pressed={lookupSort===v} onClick={()=>setLookupSort(v)}>{lookupSorts[v]}</button>)}</div></div>
    <label className="mes-lookup-group-toggle"><input type="checkbox" checked={lookupGroupCustomer} onChange={e=>setLookupGroupCustomer(e.target.checked)}/> 거래처별</label>
    <label className="mes-lookup-customer-pick"><span>거래처</span><select value={lookupCustomerPick} onChange={e=>{setLookupCustomerPick(e.target.value);setShipmentSelected({});}}><option value="">전체 거래처 ({total}건)</option>{lookupCustomerPick&&!counts.has(lookupCustomerPick)&&<option value={lookupCustomerPick}>{lookupCustomerPick} (0건)</option>}{names.map(c=><option key={c} value={c}>{c} ({counts.get(c)}건)</option>)}</select></label>
   </div></PhoneFilter>;})()}
   {(canChangeShipment||(lookupMode&&canPlanWork))&&<div className="shipment-bulk">
    <label><input type="checkbox" checked={eligible.length+uElig.length>0&&count+uCount===eligible.length+uElig.length} disabled={shipmentBusy||eligible.length+uElig.length===0} onChange={e=>setShipmentSelected(prev=>({...prev,...Object.fromEntries(eligible.map(o=>[o.id,e.target.checked])),...Object.fromEntries(uElig.map(r=>['u:'+r.id,e.target.checked]))}))}/> 전체 선택 ({count+uCount}/{eligible.length+uElig.length})</label>
    {canChangeShipment&&<button type="button" className={lookupMode?'shipment-status-pill shipment-bulk-pill':''} disabled={shipmentBusy||changeCount===0||viewAll} onClick={()=>changeShipmentStatus(toShipped?'shipped':'in_progress')}>{shipmentBusy?'처리 중…':toShipped?`선택 ${changeCount}건 출고완료`:`선택 ${changeCount}건 진행중 복귀`}</button>}{lookupMode&&canChangeShipment&&<button type="button" className="shipment-status-pill shipment-bulk-pill" disabled={!chosenCount} onClick={openDispatchRequest}>선택 {chosenCount}품목 출고요청</button>}{lookupMode&&canInstruct&&<button type="button" className="shipment-status-pill shipment-bulk-pill mes-instruct" disabled={shipmentBusy||!instructCount} title="고른 작업지시 전 발주서를 작업지시서로 보냅니다(임시저장은 제외)" onClick={()=>void instructUnissued()}>선택 {instructCount}건 작업지시</button>}{lookupMode&&canEditOrder&&<><button type="button" className="shipment-status-pill shipment-bulk-pill mes-draft-on" disabled={shipmentBusy||!draftOnCount} title="스펙이 확정되지 않은 발주서를 임시저장으로 표시합니다(작업지시 안 됨)" onClick={()=>void setDraft(true)}>선택 {draftOnCount}건 임시저장</button>{draftOffCount>0&&<button type="button" className="shipment-status-pill shipment-bulk-pill mes-draft-off" disabled={shipmentBusy} title="스펙이 확정되어 임시저장을 해제합니다" onClick={()=>void setDraft(false)}>선택 {draftOffCount}건 임시저장 해제</button>}{cancelOffCount>0&&!cancelOnCount?<button type="button" className="shipment-status-pill shipment-bulk-pill mes-draft-off" disabled={shipmentBusy} title="취소한 발주서를 다시 진행할 수 있게 되돌립니다" onClick={()=>void setCancelled(false)}>선택 {cancelOffCount}건 취소 해제</button>:<button type="button" className="shipment-status-pill shipment-bulk-pill mes-to-queue" disabled={shipmentBusy||!cancelOnCount} title="고른 발주서를 취소합니다. 작업지시서에서 빠지고 출고요청도 함께 취소됩니다(지우지 않음, 취소 해제 가능)" onClick={()=>void setCancelled(true)}>선택 {cancelOnCount}건 발주 취소</button>}</>}{lookupMode&&isAdmin&&<button type="button" className="shipment-status-pill shipment-bulk-pill mes-admin-delete" disabled={shipmentBusy||(!orders.some(o=>shipmentSelected[o.id])&&!pickedUnissued().length)} title="관리자: 고른 발주서를 통째로 삭제합니다" onClick={()=>void deleteOrders(orders.filter(o=>shipmentSelected[o.id]),lookupMode?pickedUnissued():[])}>선택 {orders.filter(o=>shipmentSelected[o.id]).length+(lookupMode?pickedUnissued().length:0)}건 삭제</button>}
   </div>}
  </div>
 }

 const[approvalOrder,setApprovalOrder]=useState('');
 // 현장 작업지시서 공정 탭: 실적을 쌓는 공정(샤링·레이저·NCT·절곡 등) + 작업지시에 실제로 쓰인 공정(기존 '절단'·비활성 포함)
 const fieldStageNames=useMemo(()=>{const used=new Set(stages.map(x=>x.stage));const ok=new Set(leafProcesses(allProcesses).map(p=>p.code));return Object.fromEntries(allProcesses.filter(p=>ok.has(p.code)||used.has(p.code)).map(p=>[p.code,p.name])) as Record<string,string>;},[allProcesses,stages]);
 const[workNotes,setWorkNotes]=useState<{line_id:string;note:string;stage_notes:Record<string,string>}[]>([]);
 // 품목 구분(구매품·재고·외주·사급, 공정 있는 품목도 가능) — 작업대기에서 고른 값(DB list_mes_none_reasons, 함수가 없는 DB에서는 빈 값)
 // 품목 구분 알약은 화면에 안 보임(2026-12-22 사용자 요청: 재고 → 이어서 구매품·외주·사급도). list_mes_none_reasons를 부르지 않아 늘 빈 값. 다시 보이려면 예전처럼 db.rpc('list_mes_none_reasons') 결과로 setNoneReasons
 const[noneReasons,setNoneReasons]=useState<Record<string,string>>({});
 // 공정 없음 품목 출고 준비 확인(출하 담당자·관리자가 누름, DB list_mes_line_ready, 함수가 없는 DB에서는 빈 값)
 const[lineReadyMap,setLineReadyMap]=useState<Record<string,{at:string;name:string}>>({});
 const[readyBusy,setReadyBusy]=useState('');
 const[workOpen,setWorkOpen]=useState<{id:string;stage?:string}|null>(null);
 const[tab,setTab]=useState('insights'),[search,setSearch]=useState(''),[busy,setBusy]=useState(false);
 // 구매 메뉴 할 일 숫자(요청됨·납품 지연)와 발주서별 구매 상태(2026-12-23 시안 purchase-more 5·7번)
 const[purchaseStart,setPurchaseStart]=useState('');
 const purchaseCounts=usePurchaseNavCounts(db,can('purchase.order'),String(tab)+':'+purchaseKey);
 const[salesKey,setSalesKey]=useState(0);const salesTodo=useSalesTodo(db,!!profile&&can('dispatch.sales')&&can('order.price'),salesKey+':'+dispatches.filter(d=>d.status==='dispatched').length);
 const orderPurchases=useOrderPurchases(db,!!profile,purchaseKey,profile?.role==='worker');/* 현장은 제작외주만(같은 품목을 또 만들지 않게) */
 useEffect(()=>{if(tab!=='purchase_po')setPurchaseStart('');},[tab]);
 // 운영 대시보드에서 발주번호를 누르면 메뉴를 옮기지 않고 그 자리에서 발주서 상세 팝업만 띄운다(2026-12-16 사용자 요청). 값은 lookupOpen과 같은 키
 const appInstalled=usePwa().installed;
 // 인터넷이 다시 연결됐거나 [저장됐는지 확인하기]를 누르면 최신 내용을 불러온다(메뉴가 따로 가진 자료는 그 메뉴의 새로고침 단추로)
 const recheckRef=useRef(()=>{});recheckRef.current=()=>{void refresh();[...document.querySelectorAll<HTMLButtonElement>('.mes-content button')].find(b=>b.textContent?.trim()==='새로고침')?.click();};
 useEffect(()=>{const on=()=>void refreshRef.current(),re=()=>recheckRef.current();window.addEventListener('online',on);window.addEventListener('mes-recheck',re);return()=>{window.removeEventListener('online',on);window.removeEventListener('mes-recheck',re);};},[]);
 const refreshRef=useRef(async()=>{});refreshRef.current=refresh;
 const[dashOrder,setDashOrder]=useState('');const[taskTodo,setTaskTodo]=useState(0);
 useEffect(()=>{if(tab==='insights'||tab==='tasks'||tab==='finish'||tab==='dispatch_sales'||tab==='purchase'||PURCHASE_SUBS.includes(tab)||!dashOrder)return;setDashOrder('');setLookupOpen(null);},[tab]);
 useEffect(()=>{if(!db||!canPlanWork||(tab!=='lookup'&&!dashOrder)){return;}let live=true;/* 취소한 발주서는 list_mes_work_queue의 removed_at으로 구분(품목 요약은 없음, 건수만) */void Promise.all([db.rpc('list_mes_unissued_orders'),db.rpc('list_mes_work_queue')]).then(([{data,error},queue])=>{if(!live)return;if(error){setUnissued([]);setMessage('작업지시 전 발주서를 불러오지 못했습니다: '+error.message);return;}const cancelled=((queue.data as {id:string;order_no:string;customer:string;project:string;order_date:string;due:string;line_count:number;removed_at:string|null;our_contact?:string}[])||[]).filter(r=>r.removed_at).map(r=>({id:r.id,order_no:r.order_no,customer:r.customer,project:r.project,po:'',order_date:r.order_date,due:r.due,line_count:r.line_count,items:[],queued_at:null,cancelled_at:r.removed_at,our_contact:r.our_contact} as UnissuedRow));if(queue.error)setMessage('취소한 발주서를 불러오지 못했습니다: '+queue.error.message);const list=[...((data as UnissuedRow[])||[]),...cancelled];setUnissued(list);setShipmentSelected(prev=>{const next={...prev};for(const k of Object.keys(next))if(k.startsWith('u:')&&!list.some(r=>'u:'+r.id===k&&(canDeleteOrder||!r.queued_at)))delete next[k];return next;});});return ()=>{live=false};},[db,canPlanWork,tab,unissuedKey,orders,!!dashOrder]);
 useEffect(()=>{if(tab!=='work')setWorkOpen(null);},[tab]);
 // 다른 화면에서 넘어온 메뉴가 접힌 묶음 안에 있으면 펼쳐 준다(기억해 둔 접힘 상태는 그대로)
 useEffect(()=>{const g=groupOf(tab);if(g)setNavClosed(v=>v.includes(g)?v.filter(x=>x!==g):v);},[tab]);
 useEffect(()=>{if(tab!=='lookup')setManagerSel(v=>v?.jump?null:v);},[tab]);
 // 왼쪽 메뉴 순서: 관리자가 정하면 모든 PC·계정이 같이 씀(mes_ui_settings 'nav_order'). 설정이 없거나 표가 없으면 기본 순서.
 const[navOrder,setNavOrder]=useState<string[]|null>(null);const[navOrderOpen,setNavOrderOpen]=useState(false);const[navOrderDraft,setNavOrderDraft]=useState<string[]>([]);const[navOrderBusy,setNavOrderBusy]=useState(false);
 useEffect(()=>{if(!db||!realProfile)return;let off=false;db.from('mes_ui_settings').select('value').eq('key','nav_order').maybeSingle().then(({data})=>{if(!off)setNavOrder(Array.isArray(data?.value)?data!.value as string[]:null);});return()=>{off=true};},[realProfile?.user_id]);
 // 메뉴를 옮기면 체크해 둔 발주서·출고요청·품목 선택을 모두 비운다(2026-12-15 사용자 요청: 다른 메뉴 갔다 와도 체크가 남아 헷갈림)
 const[finishStart,setFinishStart]=useState<{tab:'send'|'away'|'back';kind?:'plate'|'paint'}>({tab:'send'});
 useEffect(()=>{setShipmentSelected({});setDispatchSelected({});setDispatchQty({});if(tab!=='finish')setFinishStart({tab:'send'});},[tab]);
 useEffect(()=>{if(!db)return;db.auth.getSession().then(({data})=>{setSession(data.session);const saved=import.meta.env.DEV&&!data.session&&devQuickLogins.length?devSavedLogin():undefined;if(saved)void devSignIn(saved).then(setMessage);});const{data:{subscription}}=db.auth.onAuthStateChange((_e,s)=>setSession(s));return()=>subscription.unsubscribe()},[]);
 useEffect(()=>{if(db&&session)void loadProcesses(db);},[session?.user.id]);
 // 4단계: 내 작업장·작업자(현장 화면의 담당공정 탭·처리자 선택)
 const[fieldActors,setFieldActors]=useState<FieldActors>({workstations:[],workers:[]});
 useEffect(()=>{if(db&&session)void loadMyWorkstations(db,session.user.id).then(setFieldActors);else setFieldActors({workstations:[],workers:[]});},[session?.user.id,tab]);
 useEffect(()=>{if(!db||!session){setProfile(null);return;}db.from('profiles').select('*').eq('user_id',session.user.id).single().then(({data,error})=>{setProfile(data||null);if(error)setMessage('계정 권한이 등록되지 않았습니다. 관리자에게 문의하세요.')})},[session?.user?.id]);
 async function refresh(){if(!db||!profile)return;const requestId=++refreshRequestId.current;
  // 로그인 연장이 잠깐 실패하면(절전 뒤·인터넷 끊김) 로그인 표시 없이 요청이 나가 permission denied가 뜬다(2026-12-27).
  // 그때는 조회하지 않고 화면 자료를 그대로 둔 채 다음 자동 새로고침(15초)에 다시 해 본다.
  const{data:auth}=await db.auth.getSession();if(requestId!==refreshRequestId.current)return;
  if(!auth.session){setMessage(LOGIN_LOST);return;}
  // 작업대기에서 입력한 품목 특이사항·공정 코멘트(테이블이 없는 DB에서는 조용히 건너뜀)
  void db.from('line_work_notes').select('line_id,note,stage_notes').then(({data,error})=>{if(!error&&requestId===refreshRequestId.current)setWorkNotes((data as any)||[]);});
  void db.from('mes_stock_allocations').select('line_id,qty,released_at').then(({data,error})=>{if(requestId===refreshRequestId.current)setStockUseMap(error?{}:Object.fromEntries(((data as {line_id:string;qty:number;released_at:string|null}[])||[]).filter(r=>!r.released_at).map(r=>[r.line_id,Number(r.qty)])));});
  void db.rpc('list_mes_line_ready').then(({data,error})=>{if(requestId===refreshRequestId.current)setLineReadyMap(error?{}:Object.fromEntries(((data as {line_id:string;ready_at:string;ready_by_name:string}[])||[]).map(r=>[r.line_id,{at:r.ready_at,name:r.ready_by_name}])));});
 const[a,b,c,d,e,f,x]=await Promise.all([db.from('orders').select('*').order('created_at',{ascending:false}),db.from('order_lines').select('*'),db.from('line_stages').select('*'),db.from('production_entries').select('line_id,stage,qty'),db.from('production_corrections').select('id,line_id,stage,qty,reason,created_at,created_by').order('created_at',{ascending:false}),db.from('dispatch_requests').select('*,dispatch_request_items(line_id,qty)').order('created_at',{ascending:false}),db.from('mes_order_cancellations').select('order_id,cancelled_at')]);if(requestId!==refreshRequestId.current)return;if([a,b,c,d,e,f].some(r=>r.error)){setMessage(LOAD_FAIL+[a,b,c,d,e,f].filter(r=>r.error).map(r=>r.error!.message).join('; '));return;}setMessage(m=>m===LOGIN_LOST||m.startsWith(LOAD_FAIL)?'':m);/* 취소 표(20261216090000)가 없는 DB에서는 조용히 건너뜀 */setCancellations(x.error?{}:Object.fromEntries((x.data||[]).map((v:any)=>[v.order_id,v.cancelled_at])));setOrders(a.data||[]);setLines(b.data||[]);setStages(c.data||[]);setEntries(d.data||[]);setCorrections(e.data||[]);setDispatches((f.data||[]) as DispatchRequest[])}
 // 통합 뒤로가기: 열린 상세/창을 먼저 닫고, 없으면 직전 메뉴로 이동
 useBackLayer(navOrderOpen,()=>{if(!navOrderBusy)setNavOrderOpen(false);});
 const[tabHistory,setTabHistory]=useState<string[]>([]);const prevTab=useRef(tab);const tabBacking=useRef(false);
 useEffect(()=>{if(prevTab.current===tab)return;if(!tabBacking.current){const from=prevTab.current;setTabHistory(h=>[...h,from].slice(-20))}tabBacking.current=false;prevTab.current=tab},[tab]);
 // 폰에서 로그인하면 부서 첫 화면부터(영업부 내 발주, 출하 출하)
 useEffect(()=>{const t=DEPT_HOME[profile?.dept||''];setMyAll(null);if(!phone||!t||tab!=='insights')return;prevTab.current=t;setTab(t);},[viewUid,profile?.dept]);
 const backToPrevTab=tabHistory.length?()=>{const prev=tabHistory[tabHistory.length-1];setTabHistory(h=>h.slice(0,-1));tabBacking.current=true;setTab(prev)}:null;
 useBackLayer(tab==='dashboard'&&!!openedOrder,()=>setOpenedOrder(null));
 // 발주서 조회 PC 팝업의 수정 모드(저장 안 한 수정이 있으면 닫기 전에 확인)
 const[lookupEdit,setLookupEdit]=useState<string|null>(null);const[salesPrice,setSalesPrice]=useState<string|null>(null);/* 판매대기 [단가 입력하기]로 연 발주서: 저장·취소하면 팝업까지 닫고 목록으로 */const[salesPriceSaved,setSalesPriceSaved]=useState(0);const lookupDirty=useRef(false);
 const clearLookupFilters=()=>{setLookupOrderNo('');setLookupCustomer('');setLookupProject('');setLookupItem('');setLookupDateFrom('');setLookupDateTo('');setLookupCustomerPick('');};
 const closeLookup=()=>{if(lookupDirty.current&&!window.confirm('수정한 내용을 저장하지 않고 닫을까요?'))return;lookupDirty.current=false;setLookupEdit(null);setLookupOpen(null);setDashOrder('');};
 useBackLayer((tab==='lookup'||tab==='field_lookup'||!!dashOrder)&&!!lookupOpen,closeLookup);
 // PC(넓은 화면)에서는 발주서 상세가 큰 팝업으로 열림 → Esc로 닫기
 useEffect(()=>{if(!lookupOpen)return;const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&(!!dashOrder||window.matchMedia('(min-width:1100px)').matches))closeLookup();};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);},[lookupOpen,dashOrder]);
 useBackLayer(dispatchModal,()=>{if(!dispatchSaving)setDispatchModal(false)});
 useEffect(()=>{if(!profile||!db)return;refresh();const channel=db.channel('production-refresh').on('postgres_changes',{event:'*',schema:'public',table:'production_entries'},()=>refresh()).subscribe();const timer=setInterval(refresh,15000);return()=>{++refreshRequestId.current;clearInterval(timer);db.removeChannel(channel)}},[profile?.user_id]);
 const sum=(lineId:string,stage:string)=>Math.max(0,entries.filter(e=>e.line_id===lineId&&e.stage===stage).reduce((a,e)=>a+Number(e.qty),0)-corrections.filter(e=>e.line_id===lineId&&e.stage===stage).reduce((a,e)=>a+Number(e.qty),0));
 const plan=(l:Line)=>Number(l.order_qty)/Number(l.factor);
 const orderFor=(l:Line)=>orders.find(o=>o.id===l.order_id);
 const visible=lines.filter(l=>{const o=orderFor(l);return(o?.order_no+' '+o?.customer+' '+o?.project+' '+l.item_name+' '+l.spec+' '+l.thickness).toLowerCase().includes(search.toLowerCase())});
 const localToday=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
 const daysToDue=(date:string)=>{const today=localToday();const a=new Date(today+'T00:00:00').getTime(),b=new Date(date+'T00:00:00').getTime();return Number.isFinite(b)?Math.round((b-a)/86400000):null};
 // 출고 준비 상태: 공정 있는 품목 = 생산 실적, 공정 없는 품목 = 출하 담당자 준비 확인
 const shipState=(l:Line):{ready:boolean;text:string}=>{if(isShipCode(l.item_name))return {ready:true,text:''};if(!STAGE_MODE){const r=lineReadyMap[l.id];return {ready:!!r,text:(noneReasons[l.id]?noneReasons[l.id]+' · ':'')+(r?'완료':'미완료')};}const tasks=stages.filter(s=>s.line_id===l.id).sort((a,b)=>a.sort_order-b.sort_order);const tag=noneReasons[l.id]?noneReasons[l.id]+' · ':'';
  if(!tasks.length){const r=lineReadyMap[l.id];return {ready:!!r,text:(tag||'공정 없음 · ')+(r?'준비됨':'준비 확인 전')};}
  const total=plan(l);if(!Number.isFinite(total)||total<=0)return {ready:false,text:tag+'생산 진행/대기'};
  const cur=tasks.find(s=>sum(l.id,s.stage)<total-1e-8);if(!cur)return {ready:true,text:tag+'생산 완료 · 출고 가능'};
  const d=sum(l.id,cur.stage);return {ready:false,text:`${tag}${stageNames[cur.stage]||cur.stage} ${d>0?'진행':'대기'} ${d.toLocaleString()}/${total.toLocaleString()}`};};
 async function setLinesReady(ids:string[],ready:boolean){if(!db||!ids.length)return;const {error}=await db.rpc('set_mes_lines_ready',{p_line_ids:ids,p_ready:ready});if(error)throw new Error(error.message);
  const me=profile?.display_name||'나',now=new Date().toISOString();setLineReadyMap(prev=>{const next={...prev};for(const id of ids){if(ready){if(!next[id])next[id]={at:now,name:me};}else delete next[id];}return next;});}
 async function toggleLineReady(l:Line,ready:boolean){if(!db||readyBusy)return;setReadyBusy(l.id);const {error}=await db.rpc('set_mes_line_ready',{p_line_id:l.id,p_ready:ready});setReadyBusy('');
  if(error){setMessage('준비 확인을 저장하지 못했습니다: '+error.message);return;}
  if(ready)setLineReadyMap(prev=>({...prev,[l.id]:{at:new Date().toISOString(),name:profile?.display_name||'나'}}));else setLineReadyMap(prev=>{const next={...prev};delete next[l.id];return next;});}
 const lineReady=(l:Line)=>{const required=stages.filter(s=>s.line_id===l.id);return required.length>0&&Number.isFinite(plan(l))&&plan(l)>0&&required.every(s=>sum(l.id,s.stage)>=plan(l)-1e-8)};
 const orderRisk=(o:Order)=>{const d=o.due_date?daysToDue(o.due_date):null;const stat=orderStats(o);return d!==null&&d<=2&&stat.tasks>0&&stat.completed<stat.tasks?d<0?'지연':d===0?'오늘 납기':`D-${d}`:null};
 const readyOrderLines=(o:Order)=>lines.filter(l=>l.order_id===o.id&&(STAGE_MODE?lineReady(l):!!lineReadyMap[l.id])).length;
 // 발주서 진행도: 완료 = 출고완료 처리됐거나 모든 품목이 발주수량만큼 출고완료, 출고가능 = 모든 품목 완료 체크, 그 외 진행중
 const shippedQty=new Map<string,number>();for(const d of dispatches)if(d.status==='dispatched')for(const i of d.dispatch_request_items||[])shippedQty.set(i.line_id,(shippedQty.get(i.line_id)||0)+Number(i.qty));
 const lineShipped=(o:Order,l:Line)=>o.shipment_status==='shipped'||(shippedQty.get(l.id)||0)>=Number(l.order_qty);
 const orderStates=(()=>{
  const byOrder=new Map<string,{n:number;ready:number;out:number}>();for(const l of lines){if(isShipCode(l.item_name))continue;const s=byOrder.get(l.order_id)||{n:0,ready:0,out:0};s.n++;if(STAGE_MODE?shipState(l).ready:!!lineReadyMap[l.id])s.ready++;if((shippedQty.get(l.id)||0)>=Number(l.order_qty))s.out++;byOrder.set(l.order_id,s);}
  return new Map(orders.map(o=>{const s=byOrder.get(o.id);const st:LookupState=o.shipment_status==='shipped'||(!!s&&s.out===s.n)?'shipped':s&&s.ready===s.n?'ready':'in_progress';return [o.id,st] as const;}));})();
 const orderState=(o:Order):LookupState=>orderStates.get(o.id)||'in_progress';
 const orderStats=(o:Order)=>{const ls=lines.filter(l=>l.order_id===o.id);if(!STAGE_MODE){const counted=ls.filter(l=>!isShipCode(l.item_name));const c=counted.filter(l=>lineReadyMap[l.id]).length;return {items:ls.length,prod:0,stock:ls.length,tasks:counted.length,completed:c,/* 품목마다 같은 비율, 소수점은 버림(작업지시서와 같게, 다 끝나야 100%) */percent:counted.length?Math.floor(c/counted.length*100):0};}const prod=ls.filter(l=>stages.some(s=>s.line_id===l.id));const tasks=stages.filter(s=>prod.some(l=>l.id===s.line_id));const completed=tasks.filter(s=>{const l=prod.find(l=>l.id===s.line_id);return !!l&&sum(l.id,s.stage)>=plan(l)}).length;return {items:ls.length,prod:prod.length,stock:ls.length-prod.length,tasks:tasks.length,completed,percent:tasks.length?Math.round(completed/tasks.length*100):0}};
 async function signIn(e:React.FormEvent){e.preventDefault();if(!db)return;setBusy(true);const{error}=await db.auth.signInWithPassword({email:loginEmail(email),password});setBusy(false);setMessage(error?error.message:'')}
 const remainingFor=(l:Line,st:string)=>Math.max(0,plan(l)-sum(l.id,st));
 // 실적 등록: 작업장·처리자가 있으면 record_production_by(함께 기록), 없으면 기존 record_production
 async function saveEntry(l:Line,st:string,n:number,actor?:WorkActor){if(!db)throw new Error('데이터베이스 연결 없음');const{error}=actor?await db.rpc('record_production_by',{p_line_id:l.id,p_stage:st,p_qty:n,p_workstation_id:actor.workstationId,p_worker_id:actor.workerId}):await db.rpc('record_production',{p_line_id:l.id,p_stage:st,p_qty:n});if(error)throw new Error(error.message)}
 if(!db)return <main><h1>더클이엔지 생산관리</h1><p>Supabase 연결정보가 없습니다. README.md를 따라 .env 파일을 설정하세요.</p></main>;
 // 개발 서버 전용(테스트 DB): 모든 생산 실적 + 출고 목록 초기화. DB 함수는 supabase/test-only/dev_reset_production.sql(테스트 DB에만 적용).
 async function devResetProduction(){
  if(!import.meta.env.DEV||!db||busy)return;
  setBusy(true);setMessage('');
  try{
   const pre=await db.rpc('dev_reset_production',{p_confirm:false});
   if(pre.error)throw new Error(pre.error.message);
   const c=pre.data as Record<string,number>;
   const text=`[테스트용] 모든 생산공정 실적과 출고 목록을 지웁니다.

- 생산 실적 ${c.production_entries}건, 수정 이력 ${c.production_corrections}건
- 출고요청 ${c.dispatch_requests}건(품목 ${c.dispatch_request_items}건)
- 출고완료 표시된 발주서 ${c.shipped_orders}건 → 진행중으로

발주서·품목·생산 승인은 그대로 둡니다. 되돌릴 수 없습니다.
계속하려면 "초기화"를 입력하세요.`;
   if(window.prompt(text)?.trim()!=='초기화'){setMessage('생산 초기화를 취소했습니다.');return;}
   const done=await db.rpc('dev_reset_production',{p_confirm:true});
   if(done.error)throw new Error(done.error.message);
   await refresh();
   setMessage('테스트 데이터: 생산 실적과 출고 목록을 초기화했습니다.');
  }catch(e:any){setMessage('생산 초기화 실패: '+(e?.message||e));}
  finally{setBusy(false);}
 }
 async function devSwitch(a:DevLogin){if(!db)return;setBusy(true);setMessage('');if(session)await leave(db);setMessage(await devSignIn(a));setBusy(false);setSearch('');}
 if(import.meta.env.DEV&&!session&&devQuickLogins.length>0)return <main className="login dev-quick-login"><h1>더클이엔지 생산관리</h1><p>테스트 환경 · 접속할 계정을 고르세요</p><div className="dev-quick-list">{devQuickLogins.map(a=><button type="button" key={a.email} disabled={busy} onClick={()=>void devSwitch(a)}>{a.label}<small>{a.email}</small></button>)}</div><p className="alert">{message}</p><details><summary>직접 로그인</summary><form onSubmit={signIn}><label>아이디 또는 이메일<input type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>비밀번호<input type="password" required value={password} onChange={e=>setPassword(e.target.value)}/></label><button disabled={busy}>로그인</button></form></details></main>;
 if(!session)return <main className="login"><h1>더클이엔지 생산관리</h1><p>직원 전용 로그인</p><form onSubmit={signIn}><label>아이디 또는 이메일<input type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>비밀번호<input type="password" required value={password} onChange={e=>setPassword(e.target.value)}/></label><button disabled={busy}>로그인</button></form><p className="alert">{message}</p></main>;
 if(!profile)return <main><h1>계정 승인 대기</h1><p>{message}</p><button onClick={()=>leave(db)}>로그아웃</button></main>;
 if(profile.active===false)return <main className="login"><h1>사용이 중지된 계정입니다</h1><p>다시 쓰려면 관리자에게 문의하세요.</p><button onClick={()=>leave(db)}>로그아웃</button></main>;
 const worker=profile.role==='worker';
 // 운영 대시보드: 작업자는 담당 공정 기준으로만 집계
 const myStages=worker?stages.filter(x=>x.stage===profile.stage):stages;const myLines=worker?lines.filter(l=>myStages.some(x=>x.line_id===l.id)):lines;const myOrders=worker?orders.filter(o=>myLines.some(l=>l.order_id===o.id)):orders;
 const myStats=(o:Order)=>{const tasks=myStages.filter(x=>lines.some(l=>l.id===x.line_id&&l.order_id===o.id));const completed=tasks.filter(x=>{const l=lines.find(l=>l.id===x.line_id);return !!l&&sum(l.id,x.stage)>=plan(l)}).length;return {tasks:tasks.length,completed,percent:tasks.length?Math.round(completed/tasks.length*100):0}};
 const myRisk=(o:Order)=>{const d=o.due_date?daysToDue(o.due_date):null;const stat=myStats(o);return d!==null&&d<=2&&stat.tasks>0&&stat.completed<stat.tasks?d<0?'지연':d===0?'오늘 납기':`D-${d}`:null};
 // 생산 우선 확인 목록: 발주번호별로 묶어 요약
 const priorityGroups=()=>{const order=Object.keys(stageNames);const m=new Map<string,{order:Order|undefined;items:Line[];left:Map<string,number>}>();for(const l of myLines){const left=myStages.filter(x=>x.line_id===l.id&&sum(l.id,x.stage)<plan(l));if(!left.length)continue;let g=m.get(l.order_id);if(!g){g={order:orderFor(l),items:[],left:new Map()};m.set(l.order_id,g);}g.items.push(l);for(const x of left)g.left.set(x.stage,(g.left.get(x.stage)||0)+1);}return [...m.entries()].map(([id,g])=>({id,...g,stages:[...g.left.entries()].sort((a,b)=>order.indexOf(a[0])-order.indexOf(b[0]))})).sort((a,b)=>(a.order?.due_date||'9999').localeCompare(b.order?.due_date||'9999'))};
 // 5단계 외주 반출·입고: 처리 가능 = 관리자·생산관리, 담당 공정 작업자, 그 공정 작업장 계정. 화면은 작업자 계정 외 모두 조회 가능
 const outsourceCodes=allProcesses.filter(p=>p.kind==='outsource'&&p.active).map(p=>p.code);
 const canWriteStageUi=(code:string)=>['admin','production'].includes(profile.role)||profile.stage===code||fieldActors.workstations.some(w=>w.processes.includes(code));
 const outsourceAccess=outsourceCodes.length>0&&(profile.role!=='worker'||outsourceCodes.some(canWriteStageUi));
 const myLineDone=(l:Line)=>{const required=myStages.filter(x=>x.line_id===l.id);return required.length>0&&Number.isFinite(plan(l))&&plan(l)>0&&required.every(x=>sum(l.id,x.stage)>=plan(l)-1e-8)};/* 메뉴는 권한이 켜진 것만(2026-12-27) */const show=(p:Perm,...t:string[])=>can(p)?t:[];const tabs=[...show('dash.view','insights'),'tasks',...show('order.view','lookup'),...show('order.create','order_import'),...(['admin','production','sales'].includes(profile.role)?['queue']:[]),...show('work.view','work'),...show('finish.view','finish'),...show('purchase.view','purchase'),...(can('purchase.order')||can('purchase.stats')?['purchase_po']:[]),...show('purchase.vendor','purchase_vendor'),...show('purchase.stats','purchase_stats'),...(can('stock.view')&&!worker?['stock']:[]),...show('stock.items','stock_items'),...(outsourceAccess?['outsource']:[]),'prod_status','daily',...show('dispatch.view','dispatch'),...show('dispatch.stats','dispatch_stats'),...(can('dispatch.sales')&&can('order.price')?['dispatch_sales']:[]),...(can('order.create')&&can('order.price')?['sales_order']:[]),/* '발주서 조회(현장용)'(field_lookup)은 2026-12-27 사용자 요청으로 메뉴에서 뺌 */...show('cal.view','calendar'),...(profile.role==='admin'?['accounts','admin','process_settings','ecount_admin']:[])];// 작업대기 메뉴는 2026-12-15 사용자 요청으로 숨김(발주서 조회에서 바로 작업지시·임시저장). 코드(WorkQueue.tsx)와 DB는 남김
 {const k=tabs.indexOf('queue');if(k>=0)tabs.splice(k,1);}
 if(!STAGE_MODE)for(const hidden of ['outsource','prod_status','daily','process_settings']){const k=tabs.indexOf(hidden);if(k>=0)tabs.splice(k,1);}/* 묶음 순서대로(navMenu.ts) */const nav=navLayout(tabs,navOrder);tabs.splice(0,tabs.length,...navFlat(nav));/* 폰에만 있는 부서 첫 화면 */const phoneTabs=phone&&!STAGE_MODE?[...(tabs.includes('lookup')?['my']:[]),...(tabs.includes('dispatch')?['ship']:[]),...(can('stock.move')?['stock_in']:[])]:[];const activeTab=tabs.includes(tab)||phoneTabs.includes(tab)?tab:tabs[0]||'';const dashPopup=activeTab!=='lookup'&&activeTab!=='field_lookup'&&!!dashOrder&&dashOrder===lookupOpen;
 // 알림·업무요청에서 여는 곳(2027-01-02): 발주서는 지금 메뉴 위에 팝업으로, 작업지시 알림은 작업지시서로. 볼 수 없는 메뉴면 [열기]를 숨긴다
 const alarmKey=(id:string|null)=>!id||!tabs.includes('lookup')?'':cancellations[id]?(canPlanWork?'u:'+id:''):orders.some(o=>o.id===id)?id:'';
 const alarmCan=(t:AlarmTarget):boolean=>t.kind==='tasks'||t.kind==='task_done'?true:t.kind==='system'?false:t.kind==='dispatch'||t.kind==='purchase'?tabs.includes(t.kind):!!t.order_id&&(!!alarmKey(t.order_id)||tabs.includes('work')&&orders.some(o=>o.id===t.order_id)&&!cancellations[t.order_id]);
 const alarmGo=(t:AlarmTarget)=>{if(!alarmCan(t))return;closeAllLayers();if(lookupDirty.current)return;setSearch('');setMessage('');
  if(t.kind==='tasks'||t.kind==='task_done'){setTab('tasks');return;}if(t.kind==='dispatch'||t.kind==='purchase'){if(t.kind==='dispatch')setDispatchStart('');setTab(t.kind==='dispatch'&&phoneTabs.includes('ship')&&profile.dept==='출하'?'ship':t.kind);return;}
  const id=t.order_id as string,key=alarmKey(id);if((t.kind==='work'||!key)&&tabs.includes('work')&&!cancellations[id]){setWorkOpen({id});setTab('work');return;}
  setLookupEdit(null);setLookupOpen(key);if(activeTab==='lookup'){clearLookupFilters();setManagerSel({uid:viewUid,pick:'all',jump:true});setLookupView('all');}else setDashOrder(key);};
 // 영업부 폰 첫 화면 "내 발주"(PhoneDept.tsx)에 넘길 것. 출고 가능 = 완료됐고 아직 출고요청에 안 들어간 품목이 하나라도 있는 발주서
 const myName=managerOf(profile.display_name),/* 자기 이름으로 된 발주서가 없는 계정(영업보조·관리자)은 전체부터(2027-01-03 사용자 요청) */myScopeAll=myAll??(managers.names.length>0&&!managers.names.includes(myName));
 const salesHome=activeTab!=='my'?undefined:((): SalesHome=>{
  const asked=new Map<string,number>();for(const d of dispatches)if(!['cancelled','rejected'].includes(d.status))for(const i of d.dispatch_request_items||[])asked.set(i.line_id,(asked.get(i.line_id)||0)+Number(i.qty));
  const byOrder=new Map<string,Line[]>();for(const l of lines)byOrder.set(l.order_id,[...(byOrder.get(l.order_id)||[]),l]);const today=ymdOf(new Date());
  // 반려된 요청의 품목은 다시 [출고 가능]으로 돌아오므로 사유를 같이 보여 준다
  const back=new Map<string,string>();for(const d of dispatches)if(d.status==='rejected')for(const i of d.dispatch_request_items||[])if(!back.has(i.line_id))back.set(i.line_id,d.rejection_reason||'사유 없음');
  const ready:ReadyOrder[]=[],making:SalesHome['making']=[];
  for(const o of orders){if(orderState(o)==='shipped'||cancellations[o.id])continue;const ls=(byOrder.get(o.id)||[]).sort((a,b)=>a.line_no-b.line_no),left=ls.map(l=>({l,qty:Math.max(0,Number(l.order_qty)-(asked.get(l.id)||0))})).filter(x=>x.qty>0),real=left.filter(x=>!isShipCode(x.l.item_name));if(!real.length)continue;
   const ok=real.filter(x=>shipState(x.l).ready).length,mgr=managerOf(o.our_contact);if(!ok){making.push({mgr,late:!!o.due_date&&o.due_date<today});continue;}const no=real.map(x=>back.get(x.l.id)).find(Boolean);
   ready.push({id:o.id,no:o.order_no,cust:o.customer||'',proj:o.project||'',mgr,due:o.due_date||null,tag:dueTag(o.due_date),note:no?'출고요청이 반려됐습니다: '+no:'',ok,all:real.length,items:real.map(({l,qty})=>({id:l.id,no:l.line_no,name:l.item_name,spec:l.spec||'',qty,unit:l.order_unit,ready:shipState(l).ready})),extra:left.filter(x=>isShipCode(x.l.item_name)).map(x=>x.l.id)});}
  ready.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||a.no.localeCompare(b.no));
  return {me:myName,names:managers.names,all:myScopeAll,setAll:setMyAll,ready,making,canAsk:canChangeShipment,jump:myJump,
   ask:ids=>{setShipmentSelected({});setDispatchQty({});setDispatchSelected(Object.fromEntries(ids.map(i=>[i,true])));setMyAsk(n=>n+1);},
   openOrder:id=>{lookupDirty.current=false;setLookupEdit(null);setLookupOpen(id);setDashOrder(id);},
   goMaking:m=>{clearLookupFilters();setManagerSel({uid:viewUid,pick:!m?'all':m===managerFilter.me?'me':`n:${m}`});setLookupView('in_progress');setTab('lookup');}};})();
 const navLabel:Record<string,string>={dashboard:'전체현황',my:'내 발주',ship:'출하',stock_in:'재고 넣기',insights:'운영 대시보드',tasks:'업무요청',lookup:'발주서 조회',queue:'작업대기',field_lookup:'발주서 조회(현장용)',dispatch:'출고관리',calendar:'캘린더',work:'작업지시서',daily:'생산일보',order_import:'발주서 등록',sales_order:'주문서 입력',admin:'생산 승인 관리',accounts:'사용자계정 관리',process_settings:'공정·작업장 설정',finish:'후처리 관리',purchase:'구매요청',purchase_po:'구매발주서',purchase_vendor:'구매처',purchase_stats:'구매 현황',dispatch_stats:'출고 현황',dispatch_sales:'판매대기',stock:'재고관리',stock_items:'품목관리',outsource:'외주 반출·입고',prod_status:'생산현황',ecount_admin:'이카운트 연동관리'};
 const moreTabs=nav.more;
 const showMoreTabs=navMoreOpen;
 return <main className="mes-app-root"><style>{`


.shipment-toolbar{display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;align-items:center;margin:12px 0 18px}
.shipment-subtabs{display:flex;gap:6px;flex-wrap:wrap}
.shipment-subtabs button{min-width:112px}
.shipment-subtabs .shipment-active{background:#1769aa;color:#fff;border-color:#1769aa}
.shipment-bulk{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.shipment-bulk label{display:flex;align-items:center;gap:6px;font-size:13px}
.shipment-bulk input,.shipment-order-row>input{width:19px;height:19px;cursor:pointer}
.shipment-order-row{display:flex;align-items:flex-start;gap:10px;margin:8px 0}
.shipment-order-row>input{flex:none;margin-top:20px}
.shipment-order-row>.order-card,.shipment-order-row>.lookup-order{flex:1;min-width:0;margin:0}
@media(max-width:650px){.shipment-toolbar{align-items:stretch;flex-direction:column}.shipment-bulk{justify-content:space-between}}
.stage-buttons{display:flex;flex-wrap:wrap;gap:8px;flex:1 1 100%;margin-bottom:8px}.stage-choice{padding:12px 19px;min-width:76px;border-radius:9px;border:1px solid #aebdcd;background:#f3f6fa;color:#26384d;font-weight:700;cursor:pointer}.stage-choice:hover{background:#e4edf7}.stage-choice.stage-choice-active{background:#1769aa;color:#fff;border-color:#1769aa;box-shadow:0 0 0 2px #c9e1f5}.stage-choice:focus-visible{outline:3px solid #f59e0b;outline-offset:2px}@media(max-width:650px){.stage-choice{flex:1 1 28%;min-width:0;padding:13px 8px}}

.dispatch-actionbar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:12px;border:1px solid #dbe3ed;border-radius:10px;margin:12px 0;background:#f4f8fd}.dispatch-actionbar label,.dispatch-order-check{display:flex;gap:8px;align-items:center}.dispatch-order-check{padding:9px 14px;font-size:13px;background:#fafcff}.dispatch-line-name{display:flex;align-items:flex-start;gap:10px}.dispatch-line-name input{width:19px;height:19px;flex:none}.dispatch-line-qty label{font-size:12px;display:flex;flex-direction:column;gap:4px}.dispatch-line-qty input{max-width:100px;padding:7px}.dispatch-manage-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:9px;margin-top:12px;padding-top:12px;border-top:1px solid #e2e8f0}.dispatch-manage-actions button{min-height:34px;padding:7px 12px}.dispatch-delete-button{background:#fff1f2!important;color:#b42318!important;border:1px solid #fda4af!important}.dispatch-cancelled-note{margin-right:auto;color:#b42318;font-size:13px;font-weight:600}.dispatch-record:has(.dispatch-cancelled-note){background:#fafafa;opacity:.85}.dispatch-record{padding:16px;margin:12px 0;border:1px solid #dbe3ed;border-radius:10px;background:#fff}.dispatch-record p{margin:8px 0}.dispatch-record-items{border-top:1px solid #e5eaf1;margin-top:12px;padding-top:8px}.dispatch-overlay{position:fixed;inset:0;background:#0f172a99;display:flex;justify-content:center;align-items:center;z-index:1000;padding:16px}.dispatch-dialog{background:#fff;color:#172a40;border-radius:14px;padding:22px;max-width:540px;width:100%;max-height:90vh;overflow-y:auto;box-sizing:border-box}.dispatch-dialog>label{display:flex;flex-direction:column;gap:6px;margin:12px 0;font-weight:600}.dispatch-dialog textarea,.dispatch-dialog select,.dispatch-dialog input{box-sizing:border-box;width:100%;padding:10px}.dispatch-dialog textarea{min-height:60px}.dispatch-methods,.dispatch-dialog-actions{display:flex;gap:8px;margin:14px 0}.dispatch-methods button{flex:1}.dispatch-dialog-actions{justify-content:flex-end}
/* 관리자 발주서 삭제 버튼(발주서 조회·작업지시 전·작업대기·작업지시서) */
.mes-admin-delete:not(:disabled){background:#b3261e!important;color:#fff!important;border-color:#b3261e!important}
/* 발주서 조회 체크박스: 모든 단계에서 18px 고정, 기본 폼 스타일 덮어쓰기 */
.order-lookup input[type="checkbox"],
.order-lookup .shipment-order-row > input[type="checkbox"],
.order-lookup .dispatch-order-check input[type="checkbox"],
.order-lookup .dispatch-actionbar input[type="checkbox"],
.order-lookup .dispatch-line-name input[type="checkbox"]{
  appearance:auto!important;
  -webkit-appearance:checkbox!important;
  display:inline-block!important;
  width:18px!important;
  height:18px!important;
  min-width:18px!important;
  min-height:18px!important;
  max-width:18px!important;
  max-height:18px!important;
  padding:0!important;
  margin:0!important;
  flex:0 0 18px!important;
  vertical-align:middle;
  box-sizing:border-box!important;
  cursor:pointer;
  accent-color:#1769aa;
}
.order-lookup .dispatch-order-check{padding:7px 12px!important;min-height:32px;gap:8px;justify-content:flex-start}
.order-lookup .dispatch-actionbar label{display:inline-flex;align-items:center;gap:8px}
.order-lookup .shipment-order-row > input[type="checkbox"]{margin-top:16px!important}
.order-lookup .dispatch-line-name{align-items:center}
.order-lookup>input{width:100%;box-sizing:border-box;margin:10px 0}
.lookup-order{border:1px solid #dce4ed;border-radius:10px;margin:10px 0;background:#fff;overflow:hidden}
.lookup-order-heading{width:100%;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px;text-align:left;background:#f0f5fb;color:#14283f;border:0;border-radius:0}
.lookup-order-heading>span:first-child{display:flex;flex-direction:column;gap:5px}
.lookup-order-heading strong{font-size:16px}
.lookup-order-heading small,.lookup-order-meta{font-size:12px;color:#52647a}
.lookup-lines{padding:6px 14px 12px}
.lookup-line{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center;padding:12px 4px;border-bottom:1px solid #e8edf2}
.lookup-line:last-child{border-bottom:0}
.lookup-line>div{min-width:0}
.lookup-line>div strong{display:block;overflow-wrap:anywhere}
.lookup-line>div small{display:block;margin-top:4px;color:#64748b}
.lookup-line>strong{white-space:nowrap}
.lookup-line-head{font-size:12px;color:#64748b}
@media(max-width:650px){.lookup-order-heading{align-items:flex-start;flex-direction:column}.lookup-order-meta{align-self:flex-end}}
.order-edit-list{display:flex;flex-direction:column;gap:10px;margin:12px 0 28px}.order-edit-item{border:1px solid #dbe3ed;border-radius:10px;padding:14px;background:#fff}.order-edit-item p{margin:4px 0}.order-edit-item .row{align-items:center;gap:12px}.order-edit-item .form{margin-top:12px;padding:12px;background:#f4f7fb;border-radius:8px}
/* 작업지시서: PC 한 줄 한 품목, 수량은 품명 옆에 배치 */
.work-section .touch-list{display:flex!important;flex-direction:column!important;grid-template-columns:1fr!important;gap:8px!important}
.work-section .touch-item{width:100%;min-width:0;box-sizing:border-box;padding:12px 14px!important}
.work-line-main{display:grid;grid-template-columns:minmax(260px,1fr) minmax(230px,330px) 64px;gap:12px;align-items:center}
.work-line-identity{display:flex;align-items:center;gap:10px;min-width:0}
.work-line-identity .touch-name{flex:1;min-width:0}
.work-line-identity .touch-name strong{display:block;overflow-wrap:anywhere}
.work-line-identity .touch-name small{display:block;overflow-wrap:anywhere}
.work-line-numbers{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;text-align:center}
.work-line-numbers>div{display:flex;flex-direction:column;gap:2px;min-width:0;padding:5px 3px;background:#f2f5f9;border-radius:6px}
.work-line-numbers small{font-size:11px;color:#64748b}
.work-line-numbers strong{font-size:16px;font-weight:700;white-space:nowrap}
.work-line-main>.touch-status{justify-self:end}
.work-section .touch-actions{margin-top:8px!important;display:flex;justify-content:flex-end;gap:8px}
.work-section .touch-actions button{width:auto!important;min-width:110px;min-height:38px;padding:8px 14px!important;flex:none!important}
.correction-panel{margin-top:10px;padding:12px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc}.correction-panel input{max-width:140px}.correction-panel textarea{width:100%;min-height:55px;box-sizing:border-box;margin:8px 0}.correction-panel .correction-buttons{display:flex;gap:8px;flex-wrap:wrap}.correction-history{margin-top:8px;padding:8px;background:#f8fafc;border-radius:6px;font-size:13px}.correction-history p{margin:5px 0}.correction-open{margin-left:8px} @media(max-width:650px){.work-line-main{grid-template-columns:minmax(0,1fr) 64px;gap:8px}.work-line-identity{grid-column:1;grid-row:1}.work-line-main>.touch-status{grid-column:2;grid-row:1}.work-line-numbers{grid-column:1/-1;grid-row:2}.work-section .touch-actions{flex-wrap:wrap}.work-section .touch-actions button{flex:1!important}}
.pdf-preview{border:1px solid #cbd5e1;padding:16px;border-radius:12px;margin:14px 0;background:#f8fafc}.pdf-lines{display:grid;gap:10px;margin:12px 0}.pdf-line{border:1px solid #e2e8f0;border-radius:8px;padding:12px;display:flex;gap:10px;flex-wrap:wrap;align-items:center}.pdf-line label{min-width:100px;flex:1}.pdf-line input{width:100%;box-sizing:border-box}

/* Ecount-inspired compact order register */
.mes-lookup-section{max-width:none!important}
.mes-lookup-tools{display:flex;align-items:center;gap:16px;margin:14px 0 12px}
.mes-lookup-tools input{flex:1;min-width:150px}.mes-lookup-tools span{font-size:12px;color:#708197;white-space:nowrap}
.mes-lookup-result{font-size:12px;color:#6b7c90;margin:14px 0 8px}.mes-lookup-result strong{color:#1d68c7}.mes-lookup-result span{color:#9aa7b7}
.mes-lookup-scroll{overflow:auto;border:1px solid #dce4ee;border-radius:10px;background:#fff}
.mes-lookup-table{width:100%;min-width:850px;border-collapse:collapse;table-layout:fixed;font-size:12px}
.mes-lookup-table th{background:#f2f6fb;color:#4e5d70;font-weight:700;text-align:left;padding:12px 10px;border-bottom:1px solid #dbe5ef;border-right:1px solid #e4eaf2;white-space:nowrap}
.mes-lookup-table th:nth-child(1){width:48px;text-align:center}.mes-lookup-table th:nth-child(2){width:105px}.mes-lookup-table th:nth-child(3){width:135px}.mes-lookup-table th:nth-child(4){width:145px}.mes-lookup-table th:nth-child(5){width:150px}.mes-lookup-table th:nth-child(6){width:105px}.mes-lookup-table th:nth-child(7){width:240px}
.mes-lookup-row{border-bottom:1px solid #e6ebf2}.mes-lookup-row:nth-child(even){background:#fbfcfe}.mes-lookup-row.is-open{background:#edf5ff}
.mes-lookup-row td{padding:12px 10px;vertical-align:middle;line-height:1.5;overflow-wrap:anywhere;border-right:1px solid #f0f2f7}
.mes-lookup-row td:first-child{text-align:center}.mes-lookup-customer{font-weight:600;color:#233d59}.mes-lookup-nowrap{white-space:nowrap}.mes-lookup-summary{color:#334c68}.mes-lookup-num{font-variant-numeric:tabular-nums;text-align:right}
.mes-lookup-link{border:0!important;background:transparent!important;color:#176ac7!important;padding:0!important;font-size:12px!important;font-weight:800!important;text-decoration:underline;text-underline-offset:3px}
.mes-lookup-expand{border:1px solid #d8e3f0!important;background:white!important;color:#3d6d9f!important;font-size:11px!important;padding:6px 8px!important;border-radius:6px!important;white-space:nowrap}
.mes-lookup-status{display:inline-block;border-radius:5px;padding:4px 7px;font-weight:700;white-space:nowrap}.mes-lookup-status.progress{background:#e7f0ff;color:#1c65bc}.mes-lookup-status.shipped{background:#e8f7ef;color:#16804d}
.mes-lookup-detail-row td{padding:0;background:#f7faff;border-bottom:2px solid #c9dcf2}.mes-lookup-detail{padding:16px 22px 18px}.mes-lookup-detail-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;color:#244669}.mes-lookup-select-all{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600}
.mes-lookup-detail-table{border:1px solid #e0e8f1;border-radius:8px;overflow:auto;background:white}.mes-lookup-line{display:grid;grid-template-columns:50px 48px minmax(220px,1fr) 105px;gap:10px;align-items:center;min-width:480px;padding:10px 12px;border-bottom:1px solid #edf1f5;font-size:12px}.mes-lookup-line:last-child{border-bottom:0}.mes-lookup-line-heading{background:#edf3fa;font-weight:700;color:#526a84}.mes-lookup-line-name small{display:block;color:#77869a;margin-top:4px}.mes-lookup-line input[type=number]{width:90px;box-sizing:border-box;min-width:0}.mes-inline-qty{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:12px;color:#2767b2;font-weight:600}.mes-inline-qty input{padding:5px 7px!important}
.mes-lookup-section input[type=checkbox]{width:17px!important;height:17px!important;min-width:17px!important;min-height:17px!important;vertical-align:middle;accent-color:#2677da;cursor:pointer}.mes-lookup-actionbar{margin:12px 0}
.mes-lookup-progress-cell{min-width:0}.mes-lookup-progress{display:flex;align-items:center;gap:5px}.mes-lookup-progress-track{height:6px;flex:1;min-width:18px;overflow:hidden;border-radius:999px;background:#e5ecf5}.mes-lookup-progress-track>div{height:100%;border-radius:inherit;background:#2677c9;transition:width .2s ease}.mes-lookup-progress strong{min-width:26px;text-align:right;font-size:11px;color:#235d9b;font-variant-numeric:tabular-nums}.mes-lookup-progress-cell small{display:block;margin-top:4px;font-size:10px;color:#7a8ca3;white-space:nowrap}
.mes-lookup-empty{padding:24px;text-align:center;color:#8291a4}
@media(max-width:850px){.mes-lookup-detail{padding:12px}.mes-lookup-section{padding:12px!important}}

/* Full desktop width: remove original 1100px main constraint */
main.mes-app-root{max-width:none!important;width:100%!important;margin:0!important;padding:0!important;min-width:0!important}
.mes-app-root .mes-shell{width:100%;max-width:none;min-width:0}
.mes-app-root .mes-main,.mes-app-root .mes-content,.mes-app-root .mes-lookup-section{min-width:0;width:100%;max-width:none}
.mes-app-root .mes-lookup-scroll{width:100%;overflow-x:hidden}
.mes-app-root .mes-lookup-table{min-width:0!important;width:100%;table-layout:fixed}
/* v24: compact progress indicator and tighter order number / due-date columns */
.mes-app-root .mes-lookup-progress{gap:3px;justify-content:flex-start}
.mes-app-root .mes-lookup-progress-track{flex:0 1 26px;min-width:12px;max-width:26px;height:5px}
.mes-app-root .mes-lookup-progress strong{min-width:0;font-size:10px;white-space:nowrap}
.mes-app-root .mes-lookup-table th:nth-child(2),.mes-app-root .mes-lookup-table td:nth-child(2),.mes-app-root .mes-lookup-table th:nth-child(6),.mes-app-root .mes-lookup-table td:nth-child(6){padding-left:7px;padding-right:5px}
.mes-app-root .mes-lookup-table td{overflow-wrap:anywhere;word-break:break-word}
.mes-app-root .mes-lookup-detail-table{overflow-x:hidden}
.mes-app-root .mes-lookup-line{min-width:0;grid-template-columns:40px 42px minmax(0,1fr) 95px;gap:8px}
@media(max-width:780px){.mes-app-root .mes-lookup-table{font-size:11px}.mes-app-root .mes-lookup-table th,.mes-app-root .mes-lookup-table td{padding:8px 5px}.mes-app-root .mes-lookup-detail{padding:8px}.mes-app-root .mes-lookup-line{grid-template-columns:30px 28px minmax(0,1fr) 70px;gap:5px;padding:8px 4px;font-size:11px}}
/* v26: force narrow fixed columns; avoid table redistributing their unused width */
.mes-app-root .mes-lookup-table{table-layout:fixed!important;width:100%!important}
.mes-app-root .mes-lookup-table th{width:auto!important;box-sizing:border-box}
.mes-app-root .mes-lookup-table th,.mes-app-root .mes-lookup-table td{box-sizing:border-box}
/* 태블릿(1200px 이하): 품목명(요약) 칸이 0폭이 되어 행이 세로로 길어지던 문제 — 칸 폭 재배분, 긴 글자는 한 줄 말줄임 */
@media(max-width:1200px){.mes-app-root .mes-lookup-table col:nth-child(1){width:54px!important}.mes-app-root .mes-lookup-table col:nth-child(4),.mes-app-root .mes-lookup-table col:nth-child(5){width:18%!important}.mes-app-root .mes-lookup-table col:nth-child(6){width:80px!important}.mes-app-root .mes-lookup-row>td,.mes-app-root .mes-lookup-row .mes-lookup-link{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
/* 통합 뒤로가기: 화면 맨 아래 고정 줄 (내용·버튼을 가리지 않도록 자리 차지) */
.mes-back-bar{position:sticky;bottom:0;z-index:1001;display:flex;align-items:center;padding:10px 20px;background:#ffffffee;border-top:1px solid #dce4ee;box-shadow:0 -4px 14px #0f172a14}
.mes-back-btn{display:inline-flex;align-items:center;justify-content:center;min-width:120px;min-height:50px;padding:0 22px!important;border:0!important;border-radius:12px!important;background:#193e93!important;color:#fff!important;font-size:16px!important;font-weight:700;cursor:pointer}
.mes-back-btn:active{transform:scale(.97)}
.mes-back-bye{font-family:"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",sans-serif;position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:5000;padding:12px 20px;border-radius:999px;background:#0f172a;color:#fff;font-size:15px;font-weight:600;white-space:nowrap;pointer-events:none}
@media print{.mes-back-bar,.mes-back-bye{display:none}}
/* 좁은 화면(850px 이하): 메뉴 펼치기 시 화면 위에 덮어 표시. 본문 폭은 그대로 유지 */
@media(max-width:850px){
.mes-shell.mes-sidebar-overlay{padding-left:70px}
.mes-shell.mes-sidebar-overlay .mes-sidebar{position:fixed;left:0;top:0;z-index:1200;width:220px!important;flex-basis:220px!important;padding:22px 12px 16px!important;box-shadow:4px 0 24px #0f172a33}
.mes-shell.mes-sidebar-overlay .mes-brand{flex-direction:row!important;min-height:0!important;padding:0 35px 0 10px!important}
.mes-shell.mes-sidebar-overlay .mes-sidebar-toggle{position:absolute!important;right:0;top:4px;width:28px;height:28px}
.mes-shell.mes-sidebar-overlay .mes-brand>span:last-of-type,.mes-shell.mes-sidebar-overlay .mes-side-caption,.mes-shell.mes-sidebar-overlay .mes-nav-label,.mes-shell.mes-sidebar-overlay .mes-side-nav button>span:last-child,.mes-shell.mes-sidebar-overlay .mes-user-badge>span:last-child{display:block!important}
.mes-shell.mes-sidebar-overlay .mes-signout{display:inline-block!important}
.mes-shell.mes-sidebar-overlay .mes-sidebar nav.mes-side-nav button{justify-content:flex-start!important;padding:9px 12px!important}
.mes-sidebar-backdrop{position:fixed;inset:0;z-index:1150;background:#0f172a55}
}
@media(max-width:540px){.mes-shell.mes-sidebar-overlay{padding-left:55px}}
@media(min-width:851px){.mes-sidebar-backdrop{display:none}}
/* 접힌 메뉴: 아이콘 밑에 짧은 메뉴 이름 표시 */
.mes-side-nav button::after{content:none;max-width:100%;font-size:10px;font-weight:600;line-height:1.15;letter-spacing:-.3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mes-sidebar-collapsed .mes-side-nav button::after{content:attr(data-short);display:block}
.mes-sidebar-collapsed .mes-sidebar nav.mes-side-nav button{flex-direction:column!important;gap:3px!important;padding:7px 2px!important}
@media(max-width:850px){
.mes-side-nav button::after{content:attr(data-short);display:block}
.mes-sidebar nav.mes-side-nav button{flex-direction:column!important;gap:3px!important;padding:7px 2px!important}
.mes-shell.mes-sidebar-overlay .mes-side-nav button::after{content:none!important;display:none!important}
.mes-shell.mes-sidebar-overlay .mes-sidebar nav.mes-side-nav button{flex-direction:row!important;gap:10px!important}
}
/* Hwashin MES-inspired layout — original data and business logic retained */
.mes-shell{display:flex;min-height:100vh;background:#f6f8fc;color:#1d2a40}
.mes-sidebar{width:220px;flex:0 0 220px;background:#fff;border-right:1px solid #e4eaf3;position:sticky;top:0;height:100vh;display:flex;flex-direction:column;box-sizing:border-box;padding:22px 12px 16px}
.mes-brand{display:flex;align-items:center;gap:10px;padding:0 10px;font-size:16px;font-weight:800;letter-spacing:-.4px;color:#2167c5}
.mes-brand-mark{display:grid;place-items:center;width:37px;height:37px;border-radius:11px;background:#2478e7;color:white;font-size:15px;letter-spacing:-1px}
.mes-side-caption{font-size:11px;color:#8a99ad;margin:12px 12px 28px}
.mes-nav-label{color:#9aa6b6;font-size:11px;font-weight:700;margin:0 12px 10px}
.mes-sidebar nav.mes-side-nav{display:flex;flex-direction:column;gap:5px;padding:0;margin:0;background:transparent;box-shadow:none;border:0}
.mes-sidebar nav.mes-side-nav button{display:flex;align-items:center;gap:12px;text-align:left;border:0;background:transparent;color:#4c5c72;border-radius:10px;min-height:44px;width:100%;padding:10px 13px;font-size:14px;font-weight:600}
.mes-sidebar nav.mes-side-nav button.mes-nav-active{background:#e9f2ff;color:#176ad4}
.mes-ready-btn{margin-left:6px;padding:2px 8px!important;font-size:12px!important;border:1px solid #9fb3cf!important;border-radius:6px!important;background:#fff!important;color:#24497f!important;min-height:0!important}
.mes-sidebar nav.mes-side-nav button.mes-nav-more{color:#7a879a;font-size:13px;margin-top:6px;border-top:1px dashed #dde4ee;border-radius:0 0 8px 8px}
.mes-nav-icon{display:inline-flex;justify-content:center;align-items:center;width:25px;height:25px;flex-shrink:0;color:#6a7d97}.mes-nav-active .mes-nav-icon{color:#176ad4}.mes-side-nav button:hover:not(.mes-nav-active) .mes-nav-icon{color:#256ed2}
.mes-sidebar-bottom{margin-top:auto;border-top:1px solid #edf0f5;padding:18px 8px 0}
.mes-user-badge{display:flex;align-items:center;gap:9px;margin-bottom:12px;font-size:13px}
.mes-user-badge small{display:block;color:#94a0b2;font-size:11px;margin-top:3px}
.mes-avatar{width:34px;height:34px;border-radius:50%;background:#dcecff;color:#2167c5;display:grid;place-items:center;font-weight:700}
.mes-sidebar .mes-signout{width:100%;background:#f2f5f9;color:#5e6e81;border:0;padding:10px;border-radius:9px}
.mes-main{flex:1;min-width:0}
.mes-topbar{background:#fff;min-height:92px;border-bottom:1px solid #e9eef5;display:flex;align-items:center;justify-content:space-between;padding:16px 34px;box-sizing:border-box}
.mes-topbar small{font-size:11px;color:#9aa7b8;letter-spacing:.5px}
.mes-topbar h1{margin:5px 0 0;font-size:24px;line-height:1.3;color:#172b47}
.mes-topbar-right{display:flex;align-items:center;gap:8px;color:#74859a;font-size:12px}
.mes-live-dot{width:8px;height:8px;border-radius:50%;background:#22bd81}
.mes-today{margin-left:14px;background:#f2f6fc;padding:9px 12px;border-radius:8px}
.mes-content{max-width:1480px;margin:auto;padding:28px 34px 60px}
.mes-content>section{background:#fff;border:1px solid #e6ecf4;border-radius:14px;padding:24px;box-shadow:0 3px 18px rgba(27,56,97,.035);margin:0 0 18px}
.mes-content>section h2{font-size:18px;color:#1b304e}
.mes-content button:not(.stage-choice):not(.touch-complete-all):not(.mes-nav-active){transition:filter .15s ease}
.mes-content button:hover{filter:brightness(.97)}
.mes-content .summary-grid>div{border:1px solid #e7edf6;border-radius:12px;background:#f8fbff}
.mes-content .order-card,.mes-content .lookup-order,.mes-content .dispatch-record,.mes-content .work-order{border-radius:12px}
.mes-content input,.mes-content select,.mes-content textarea{border-color:#d8e2ee}
@media(max-width:850px){.mes-sidebar{width:70px;flex-basis:70px;padding:16px 7px}.mes-brand{padding:0 8px}.mes-brand>span:last-child,.mes-side-caption,.mes-nav-label,.mes-side-nav button>span:last-child,.mes-user-badge>span:last-child,.mes-signout{display:none!important}.mes-sidebar nav.mes-side-nav button{justify-content:center;padding:9px}.mes-nav-icon{width:auto}.mes-sidebar-bottom{padding:12px 0}.mes-user-badge{justify-content:center}.mes-topbar{padding:16px 18px}.mes-content{padding:18px 12px}.mes-today{display:none}}
@media(max-width:540px){.mes-sidebar{width:55px;flex-basis:55px}.mes-brand-mark{width:31px;height:31px;font-size:12px}.mes-topbar h1{font-size:19px}.mes-content>section{padding:14px}.mes-topbar-right{font-size:10px}}

/* Ecount-style full-width item detail grid */
.mes-app-root .mes-ecount-details{width:100%;overflow-x:auto}
.mes-app-root .mes-ecount-details .mes-lookup-line{display:grid;grid-template-columns:35px 36px minmax(150px,2fr) minmax(115px,1.45fr) 62px 56px 42px 60px 55px 75px 58px 91px minmax(90px,1fr);gap:0;min-width:0;padding:0;align-items:stretch}
.mes-app-root .mes-ecount-details .mes-lookup-line>span{padding:12px 6px;border-right:1px solid #e6edf5;min-width:0;overflow-wrap:anywhere;display:flex;align-items:center}
.mes-app-root .mes-ecount-details .mes-lookup-line>span:last-child{border-right:0}
.mes-app-root .mes-ecount-details .mes-lookup-line-heading>span{padding:10px 5px;justify-content:center;text-align:center;white-space:nowrap}
.mes-app-root .mes-ecount-details .mes-lookup-line .mes-lookup-line-name{display:block}
.mes-app-root .mes-ecount-details .mes-lookup-line-name strong{font-size:12px}
.mes-app-root .mes-ecount-details .mes-number{justify-content:flex-end;font-variant-numeric:tabular-nums}
.mes-app-root .mes-ecount-details .mes-inline-qty{flex-wrap:wrap}
@media(max-width:1250px){.mes-app-root .mes-ecount-details .mes-lookup-line{grid-template-columns:30px 28px minmax(120px,2fr) minmax(95px,1.4fr) 48px 44px 34px 46px 42px 55px 46px 78px minmax(65px,1fr) 56px}.mes-app-root .mes-ecount-details .mes-lookup-line>span{padding:9px 3px;font-size:10px}}
@media(max-width:900px){.mes-app-root .mes-ecount-details .mes-lookup-line{min-width:1050px}}

/* Field order lookup: omit three price columns and use the available width. */
.mes-app-root .mes-ecount-details.mes-field-details .mes-lookup-line{grid-template-columns:35px 36px minmax(150px,2fr) minmax(115px,1.45fr) 62px 56px 42px 60px 91px minmax(90px,1fr) 62px}
@media(max-width:1250px){.mes-app-root .mes-ecount-details.mes-field-details .mes-lookup-line{grid-template-columns:30px 28px minmax(120px,2fr) minmax(95px,1.4fr) 48px 44px 34px 46px 78px minmax(65px,1fr) 56px}}
@media(max-width:900px){.mes-app-root .mes-ecount-details.mes-field-details .mes-lookup-line{min-width:760px}}

/* Collapsible dispatch requests: compact list, expanded details retain actions */
.dispatch-tab .dispatch-collapsible{padding:0;overflow:hidden;margin:10px 0}
.dispatch-tab .dispatch-summary{display:flex;align-items:center;justify-content:space-between;gap:16px;cursor:pointer;list-style:none;padding:15px 18px;background:#fff}
.dispatch-tab .dispatch-summary::-webkit-details-marker{display:none}
.dispatch-tab .dispatch-summary:hover{background:#f7faff}
.dispatch-tab .dispatch-summary-main{display:flex;align-items:flex-start;flex-direction:column;gap:4px;min-width:0;flex:1}
.dispatch-tab .dispatch-summary-main strong{font-size:14px}
.dispatch-tab .dispatch-summary-main small{font-size:11px;color:#72839b}
.dispatch-tab .dispatch-summary-customer{font-size:12px;color:#415a79;overflow-wrap:anywhere}
.dispatch-tab .dispatch-summary-right{display:flex;align-items:center;gap:12px;flex-shrink:0}
.dispatch-tab .dispatch-summary-count{font-size:12px;color:#63758d;white-space:nowrap}
.dispatch-tab .dispatch-chevron{font-size:22px;line-height:1;color:#64748b;transition:transform .15s}
.dispatch-tab details[open] .dispatch-chevron{transform:rotate(180deg)}
.dispatch-tab .dispatch-expanded{border-top:1px solid #e5eaf1;padding:14px 18px 18px}
.dispatch-tab .dispatch-expanded>p{margin:7px 0}
@media(max-width:600px){.dispatch-tab .dispatch-summary{padding:12px;gap:8px}.dispatch-tab .dispatch-summary-right{gap:5px}.dispatch-tab .dispatch-summary-count{display:none}.dispatch-tab .dispatch-expanded{padding:12px}}

.dispatch-tab .dispatch-filters{display:flex;flex-wrap:wrap;align-items:end;gap:10px 14px;margin:14px 0 18px;padding:14px;background:#f6f9fd;border:1px solid #e2eaf5;border-radius:12px}
.dispatch-tab .dispatch-filters label{display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;color:#52647d}
.dispatch-tab .dispatch-filters select,.dispatch-tab .dispatch-filters input{min-width:148px;max-width:220px;height:38px;box-sizing:border-box;background:white;border:1px solid #cfdcec;border-radius:8px;padding:7px 10px}
.dispatch-tab .dispatch-filters button{height:38px}
.dispatch-tab .dispatch-filter-count{margin-left:auto;color:#5b708d;font-size:12px;padding-bottom:10px;white-space:nowrap}
.dispatch-tab .dispatch-seq{color:#2167c5;background:#e9f2ff;border-radius:6px;padding:4px 7px;margin-right:8px;font-size:12px;font-weight:700}
@media(max-width:650px){.dispatch-tab .dispatch-filters label{flex:1 1 140px}.dispatch-tab .dispatch-filters select,.dispatch-tab .dispatch-filters input{width:100%;min-width:0}.dispatch-tab .dispatch-filter-count{width:100%;text-align:right;padding-bottom:0}}

.dispatch-tab{font-family:inherit;color:#23344e}
.dispatch-tab .dispatch-filters{background:#f7faff;border-color:#e5edf8;border-radius:14px}
.dispatch-tab .dispatch-filters select,.dispatch-tab .dispatch-filters input{border-radius:10px;font-family:inherit}
.dispatch-tab .dispatch-selection-bar{display:flex;align-items:center;gap:14px;margin:12px 0 14px;padding:11px 15px;border:1px solid #e5edf8;background:#f8fbff;border-radius:12px;color:#546b8a;font-size:13px}
.dispatch-tab .dispatch-selection-bar label{display:flex;align-items:center;gap:8px;font-weight:600}
.dispatch-tab .dispatch-selection-bar input,.dispatch-tab .dispatch-row-select input{width:16px;height:16px;accent-color:#2876dc;cursor:pointer}
.dispatch-tab .dispatch-selection-bar button{margin-left:auto;font-size:12px}
.dispatch-tab .dispatch-selection-bar button+button{margin-left:0}
.dispatch-tab .dispatch-selectable-row{display:flex;align-items:stretch;gap:9px;margin-bottom:12px}
.dispatch-tab .dispatch-selectable-row>.dispatch-record{flex:1;min-width:0;margin:0;border-radius:13px}
.dispatch-tab .dispatch-row-select{display:flex;align-items:flex-start;padding-top:23px;cursor:pointer}
.dispatch-tab .dispatch-seq{display:inline-flex;align-items:center;justify-content:center;min-width:25px;padding:4px 8px;border-radius:8px;background:#eaf3ff;color:#226bd0;font-weight:700;font-size:13px}
@media(max-width:600px){.dispatch-tab .dispatch-selection-bar{flex-wrap:wrap}.dispatch-tab .dispatch-selection-bar button{margin-left:0}.dispatch-tab .dispatch-row-select{padding-top:18px}}

/* Number badges are the selection controls (Ecount-style). */
.dispatch-tab .dispatch-selectable-row{gap:8px;align-items:stretch}
.dispatch-tab .dispatch-number-select{align-self:flex-start;display:inline-flex;align-items:center;justify-content:center;flex:0 0 22px;width:22px;height:22px;min-width:22px;min-height:22px;margin-top:17px;padding:0!important;background:#fff!important;border:1px solid #cdd9e8!important;border-radius:5px!important;color:#8fa0b7!important;font-size:12px!important;line-height:1!important;font-weight:600!important;box-shadow:none!important;cursor:pointer}
.dispatch-tab .dispatch-number-select.is-selected{background:#1f4da5!important;border-color:#1f4da5!important;color:#fff!important}
.dispatch-tab .dispatch-number-select:focus-visible{outline:3px solid #9ac7ff;outline-offset:2px}
.dispatch-tab .dispatch-row-checked>.dispatch-record{background:#eaf5ff;border-color:#c3dcf7}
.dispatch-tab .dispatch-row-checked>.dispatch-record>.dispatch-summary{background:#eaf5ff}
@media(max-width:600px){.dispatch-tab .dispatch-number-select{margin-top:15px}}

/* Ecount-style number selection for both office and field order lookup. */
.mes-lookup-table .mes-order-number-select{display:inline-flex;align-items:center;justify-content:center;width:26px;min-width:26px;max-width:26px;height:26px;min-height:26px;box-sizing:border-box;aspect-ratio:1/1;padding:0!important;border:1px solid #cad7e7!important;border-radius:5px!important;background:#fff!important;color:#91a0b3!important;font-size:11px!important;line-height:1!important;font-weight:600!important;box-shadow:none!important;cursor:pointer}
.mes-lookup-table .mes-order-number-select.is-selected{background:#193e93!important;border-color:#193e93!important;color:#fff!important}
.mes-lookup-table .mes-order-number-select:disabled{opacity:.5;cursor:not-allowed}
.mes-lookup-table .mes-order-number-select:focus-visible{outline:3px solid #9bcaff;outline-offset:2px}
.mes-lookup-table .mes-lookup-row.is-selected{background:#e6f4ff!important}
.mes-lookup-table .mes-lookup-row.is-selected td{border-bottom-color:#c9e1fa}


/* Match order-lookup status buttons to dispatch-request rounded status pills. */
.shipment-subtabs{gap:7px}
.shipment-subtabs .shipment-status-pill{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:0;min-height:34px;padding:7px 13px;border:1px solid transparent!important;border-radius:999px!important;background:#edf3fc!important;color:#627797!important;font-family:inherit;font-size:12px!important;font-weight:650!important;white-space:nowrap;box-shadow:none!important;cursor:pointer}
.shipment-subtabs .shipment-status-pill.active{background:#173f94!important;color:#fff!important;border-color:#173f94!important}
.shipment-subtabs .shipment-status-pill:hover:not(.active){background:#dfeafb!important;color:#2457a8!important}
.shipment-subtabs .shipment-status-pill:focus-visible{outline:3px solid #99c9ff;outline-offset:2px}
.shipment-subtabs .shipment-pill-count{font-size:11px;opacity:.78}
.shipment-subtabs .shipment-status-pill.active .shipment-pill-count{opacity:1}

/* Calendar-inspired one-tap status filters */
.dispatch-tab .dispatch-status-tabs{display:flex;align-items:center;flex-wrap:wrap;gap:7px;width:100%;padding:2px 0 7px}
.dispatch-tab .dispatch-status-pill{display:inline-flex;align-items:center;gap:6px;justify-content:center;min-height:34px;border:1px solid transparent!important;border-radius:999px!important;padding:7px 13px!important;background:#edf3fc!important;color:#627797!important;font-family:inherit;font-size:12px!important;font-weight:650!important;white-space:nowrap;box-shadow:none!important;cursor:pointer}
.dispatch-tab .dispatch-status-pill.active{background:#173f94!important;color:#fff!important;border-color:#173f94!important}
.dispatch-tab .dispatch-status-pill:hover:not(.active){background:#dfeafb!important;color:#2457a8!important}
.dispatch-tab .dispatch-status-pill:focus-visible{outline:3px solid #99c9ff;outline-offset:2px}
.dispatch-tab .dispatch-pill-count{font-size:11px;opacity:.78}
.dispatch-tab .dispatch-status-pill.active .dispatch-pill-count{opacity:1}

/* Group dispatch line items by order number; show order/customer/project once. */
.dispatch-tab .dispatch-grouped-items{display:flex;flex-direction:column;gap:13px;margin:15px 0}
.dispatch-tab .dispatch-order-group{border:1px solid #dfe8f5;border-radius:12px;overflow:hidden;background:#fff}
.dispatch-tab .dispatch-order-group-heading{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 15px;background:#eff6ff;color:#28496e;font-size:13px}
.dispatch-tab .dispatch-order-group-heading>strong{color:#1959b1;font-size:13px;white-space:nowrap}
.dispatch-tab .dispatch-order-group-heading>span{flex:1;min-width:180px}
.dispatch-tab .dispatch-order-group-heading>small{color:#7188a3;white-space:nowrap}
.dispatch-tab .dispatch-group-table-head,.dispatch-tab .dispatch-group-table-row{display:grid;grid-template-columns:44px minmax(0,1fr) 135px;align-items:center;gap:12px;padding:9px 15px}
.dispatch-tab .dispatch-group-table-head{background:#f8fbff;color:#8292a7;font-size:11px;font-weight:700;border-bottom:1px solid #e5edf6}
.dispatch-tab .dispatch-group-table-row{border-bottom:1px solid #edf1f6;font-size:13px;color:#263f5e}
.dispatch-tab .dispatch-group-table-row:last-child{border-bottom:0}
.dispatch-tab .dispatch-group-table-row>strong{text-align:right;white-space:nowrap;color:#1d375a;font-variant-numeric:tabular-nums}
.dispatch-tab .dispatch-group-table-head>span:last-child{text-align:right}
@media(max-width:600px){.dispatch-tab .dispatch-group-table-head,.dispatch-tab .dispatch-group-table-row{grid-template-columns:minmax(0,1fr) 95px;padding:9px 10px}.dispatch-tab .dispatch-order-group-heading{padding:10px}}
.dispatch-tab .dispatch-item-number{font-size:12px;color:#7188a3;font-weight:700;text-align:center}.dispatch-tab .dispatch-group-table-head>span:first-child{text-align:center}\n
/* Desktop sidebar collapse: icon-only, with a persistent visible toggle. */
.mes-sidebar .mes-brand{position:relative;min-height:38px;padding-right:35px}
.mes-sidebar .mes-sidebar-toggle{position:absolute;right:0;top:4px;width:28px;height:28px;display:flex;align-items:center;justify-content:center;background:#edf4fd;border:1px solid #d9e6f6;border-radius:8px;color:#3472c8;font-size:12px;cursor:pointer;padding:0;box-shadow:none}
.mes-sidebar .mes-sidebar-toggle:hover{background:#dcecff}
.mes-sidebar-collapsed .mes-sidebar{width:68px;flex-basis:68px;padding:16px 7px}
.mes-sidebar-collapsed .mes-brand{padding:0;display:flex;flex-direction:column;gap:9px;align-items:center;min-height:76px}
.mes-sidebar-collapsed .mes-brand>span:last-of-type,.mes-sidebar-collapsed .mes-side-caption,.mes-sidebar-collapsed .mes-nav-label,.mes-sidebar-collapsed .mes-side-nav button>span:last-child,.mes-sidebar-collapsed .mes-user-badge>span:last-child,.mes-sidebar-collapsed .mes-signout{display:none!important}
.mes-sidebar-collapsed .mes-sidebar-toggle{position:static;width:27px;height:25px}
.mes-sidebar-collapsed .mes-sidebar nav.mes-side-nav button{justify-content:center;padding:9px 0;min-height:43px}
.mes-sidebar-collapsed .mes-nav-icon{width:auto}
.mes-sidebar-collapsed .mes-sidebar-bottom{padding:12px 0}
.mes-sidebar-collapsed .mes-user-badge{justify-content:center}
@media(max-width:850px){.mes-sidebar .mes-brand{padding-right:0;flex-direction:column;min-height:76px;gap:9px}.mes-sidebar .mes-sidebar-toggle{position:static;width:27px;height:25px;align-self:center}.mes-sidebar .mes-brand>span:last-of-type{display:none}}

/* v27: lookup filters and both action buttons in one compact pill toolbar */
.mes-lookup-section .shipment-toolbar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin:12px 0}
.mes-lookup-section .shipment-bulk{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.mes-lookup-section .shipment-bulk .shipment-bulk-pill{display:inline-flex;align-items:center;justify-content:center;min-height:34px;padding:7px 13px;border-radius:999px!important;border:1px solid transparent!important;background:#edf3fc!important;color:#627797!important;font-size:12px!important;font-weight:650!important;box-shadow:none!important;white-space:nowrap}
.mes-lookup-section .shipment-bulk .shipment-bulk-pill:not(:disabled){background:#173f94!important;color:white!important}
.mes-lookup-section .shipment-bulk .shipment-bulk-pill:disabled{opacity:.5;cursor:not-allowed}

/* v28: calendar-icon date filtering */
/* Unified dispatch period picker */
.dispatch-tab .dispatch-period-filter{display:flex;flex-direction:column;gap:5px;position:relative}
.dispatch-tab .dispatch-period-label{font-size:12px;font-weight:700;color:#52647d}
.dispatch-tab .dispatch-period-anchor{display:flex;align-items:center;gap:9px;position:relative;min-height:38px}
.dispatch-tab .dispatch-filters .dispatch-period-trigger{width:40px;height:38px;display:flex;align-items:center;justify-content:center;flex:0 0 40px;padding:0;background:#fff;border:1px solid #cad9ed;border-radius:11px;color:#2464ae;box-shadow:0 2px 6px rgba(25,69,120,.06);cursor:pointer}
.dispatch-tab .dispatch-filters .dispatch-period-trigger:hover,.dispatch-tab .dispatch-filters .dispatch-period-trigger.is-open{background:#eaf3ff;border-color:#79a8df}
.dispatch-tab .dispatch-period-value{font-size:12px;font-weight:600;color:#456281;white-space:nowrap}
.dispatch-tab .dispatch-period-popover{position:absolute;top:calc(100% + 8px);left:0;z-index:50;width:270px;max-width:calc(100vw - 45px);padding:15px;background:#fff;border:1px solid #d7e3f2;border-radius:14px;box-shadow:0 14px 35px rgba(28,61,100,.17);display:flex;flex-direction:column;gap:11px}
.dispatch-tab .dispatch-period-popover-title{display:flex;align-items:center;gap:7px;color:#1c467e;font-weight:700;font-size:13px}
.dispatch-tab .dispatch-filters .dispatch-period-popover label{display:flex;flex-direction:column;gap:5px;flex:none;font-size:12px;font-weight:600;color:#536984}
.dispatch-tab .dispatch-filters .dispatch-period-popover input[type="date"]{width:100%;min-width:0;max-width:none;height:38px;color:#29466a;background:#fff}
.dispatch-tab .dispatch-period-popover-actions{display:flex;justify-content:flex-end;gap:7px}
.dispatch-tab .dispatch-filters .dispatch-period-popover-actions button{height:34px;padding:0 12px;border-radius:9px;font-size:12px}
.dispatch-tab .dispatch-filters label.dispatch-calendar-filter{flex:0 0 auto;min-width:0}
.dispatch-tab .dispatch-filters .dispatch-calendar-control{display:flex;align-items:center;gap:8px;min-height:38px}
.dispatch-tab .dispatch-filters .dispatch-calendar-control input[type="date"]{display:block;min-width:0!important;max-width:none!important;width:40px!important;height:38px!important;padding:0!important;box-sizing:border-box;cursor:pointer;position:relative;color:transparent}
.dispatch-tab .dispatch-filters .dispatch-calendar-control input[type="date"]::-webkit-datetime-edit{display:none}
.dispatch-tab .dispatch-filters .dispatch-calendar-control input[type="date"]::-webkit-calendar-picker-indicator{display:block;position:absolute;inset:0;width:100%;height:100%;margin:0;padding:10px;box-sizing:border-box;cursor:pointer;opacity:1}
.dispatch-tab .dispatch-filters .dispatch-calendar-value{font-size:12px;color:#52647d;font-weight:500;white-space:nowrap}
@media(max-width:650px){.dispatch-tab .dispatch-filters label.dispatch-calendar-filter{flex:0 0 auto}.dispatch-tab .dispatch-filters .dispatch-calendar-control input[type="date"]{width:40px!important}}
/* v31 dispatch table: separate item summary and rightmost status */
.dispatch-tab .dispatch-table-heading,.dispatch-tab .dispatch-selectable-row{display:grid;grid-template-columns:26px minmax(0,1fr);gap:8px;align-items:stretch}
.dispatch-tab .dispatch-table-heading{margin:12px 0 8px;background:#f0f5fb;border:1px solid #d9e4f2;border-radius:9px;color:#385477;font-size:12px;font-weight:700}
.dispatch-tab .dispatch-heading-select{display:flex;justify-content:center;align-items:center;padding:12px 0}
.dispatch-tab .dispatch-heading-columns,.dispatch-tab .dispatch-summary-main{display:grid;grid-template-columns:140px minmax(115px,1fr) minmax(150px,1.35fr) minmax(170px,1.4fr) 115px 85px;gap:10px;align-items:center;min-width:0}
.dispatch-tab .dispatch-heading-columns{padding:12px 15px 12px 18px}
.dispatch-tab .dispatch-heading-columns>span:last-child{text-align:right}
.dispatch-tab .dispatch-selectable-row{margin-bottom:9px}
.dispatch-tab .dispatch-selectable-row>.dispatch-record{width:100%;min-width:0;margin:0;box-sizing:border-box}
.dispatch-tab .dispatch-number-select{justify-self:center;align-self:start;margin-top:18px}
.dispatch-tab .dispatch-summary{display:block;padding:14px 15px 14px 18px;cursor:pointer}
.dispatch-tab .dispatch-summary-main{width:100%;font-size:12px}
.dispatch-tab .dispatch-summary-main>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dispatch-tab .dispatch-summary-date{color:#536b88;font-size:11px}
.dispatch-tab .dispatch-summary-customer{font-weight:600;color:#254568;font-size:12px}
.dispatch-tab .dispatch-summary-project{color:#405c7d;font-size:12px}
.dispatch-tab .dispatch-summary-item{font-size:12px;color:#365777}
.dispatch-tab .dispatch-summary-method{font-size:12px;font-weight:600;color:#27568a}
.dispatch-tab .dispatch-summary-status{justify-self:end;text-align:right;font-size:12px;font-weight:600;letter-spacing:0;color:#244c81;font-family:inherit}
@media(max-width:1050px){.dispatch-tab .dispatch-heading-columns,.dispatch-tab .dispatch-summary-main{grid-template-columns:120px minmax(95px,1fr) minmax(115px,1.2fr) minmax(130px,1.3fr) 95px 75px;gap:6px}}
@media(max-width:740px){.dispatch-tab .dispatch-table-heading,.dispatch-tab .dispatch-selectable-row{min-width:760px}.dispatch-tab .dispatch-heading-columns,.dispatch-tab .dispatch-summary-main{grid-template-columns:110px 105px 130px 160px 95px 75px}}

/* Independent, combinable order lookup filters */
.mes-lookup-tools.mes-lookup-multifilter{display:grid;grid-template-columns:minmax(140px,1fr) minmax(140px,1fr) minmax(170px,1.3fr) minmax(160px,1.2fr) auto;gap:9px;align-items:center}
.mes-lookup-tools.mes-lookup-multifilter input{width:100%;min-width:0;box-sizing:border-box}
.mes-lookup-tools.mes-lookup-multifilter>span{white-space:nowrap}
@media(max-width:850px){.mes-lookup-tools.mes-lookup-multifilter{grid-template-columns:repeat(2,minmax(0,1fr))}.mes-lookup-tools.mes-lookup-multifilter>span{grid-column:1/-1}}

/* Order lookup: matching typography and one due-date calendar range picker */
.mes-lookup-tools.mes-lookup-multifilter{grid-template-columns:minmax(90px,auto) minmax(120px,1fr) minmax(120px,1fr) minmax(150px,1.3fr) minmax(140px,1.2fr) auto;align-items:end}
.mes-lookup-tools.mes-lookup-multifilter>input{height:42px;font-family:inherit;font-size:13px;font-weight:400;letter-spacing:normal;color:#29466a}
.mes-lookup-tools.mes-lookup-multifilter>input::placeholder{font-family:inherit;font-size:13px;font-weight:400;letter-spacing:normal;color:#8090a6;opacity:1}
.mes-lookup-period-filter{display:flex;flex-direction:column;gap:5px;position:relative}
.mes-lookup-period-label{font-size:12px;font-weight:700;color:#52647d}
.mes-lookup-period-anchor{display:flex;align-items:center;gap:7px;position:relative;min-height:42px}
.mes-lookup-tools .mes-lookup-period-trigger{display:flex;align-items:center;justify-content:center;width:42px;height:42px;flex:0 0 42px;padding:0;background:#fff;border:1px solid #cad9ed;border-radius:11px;color:#2464ae;box-shadow:0 2px 6px rgba(25,69,120,.06);cursor:pointer}
.mes-lookup-tools .mes-lookup-period-trigger:hover,.mes-lookup-tools .mes-lookup-period-trigger.is-open{background:#eaf3ff;border-color:#79a8df}
.mes-lookup-period-value{font-size:11px;color:#456281;white-space:nowrap}
.mes-lookup-period-popover{position:absolute;top:calc(100% + 8px);right:0;z-index:60;width:270px;max-width:calc(100vw - 40px);padding:15px;background:#fff;border:1px solid #d7e3f2;border-radius:14px;box-shadow:0 14px 35px rgba(28,61,100,.17);display:flex;flex-direction:column;gap:11px}
.mes-lookup-period-popover-title{display:flex;align-items:center;gap:7px;font-size:13px;font-weight:700;color:#1c467e}
.mes-lookup-period-popover label{display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;color:#536984}
.mes-lookup-period-popover input[type=date]{width:100%;height:38px;box-sizing:border-box;min-width:0;font:inherit;color:#29466a}
.mes-lookup-period-actions{display:flex;justify-content:flex-end;gap:7px}
.mes-lookup-period-actions button{height:34px;padding:0 12px;border-radius:9px;font-size:12px}
@media(max-width:1050px){.mes-lookup-tools.mes-lookup-multifilter{grid-template-columns:repeat(2,minmax(0,1fr))}.mes-lookup-tools.mes-lookup-multifilter>span{grid-column:1/-1}}

/* Order lookup bottom actions */
.mes-lookup-bottom-actions{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:12px;padding:11px 12px;background:#f7f9fc;border:1px solid #dce6f1;border-radius:10px}
.mes-lookup-bottom-menu{position:relative}
.mes-lookup-bottom-actions .mes-lookup-action-btn{height:33px;padding:0 13px;background:#fff;border:1px solid #cbd8e7;border-radius:6px;color:#25486f;font-family:inherit;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}
.mes-lookup-bottom-actions .mes-lookup-action-btn:hover:not(:disabled){background:#edf4fc;border-color:#87afd9}
.mes-lookup-bottom-actions .mes-lookup-action-btn:disabled{opacity:.45;cursor:not-allowed}
.mes-lookup-bottom-actions .mes-lookup-action-btn span{margin-left:5px}
.mes-lookup-action-menu{position:absolute;bottom:calc(100% + 5px);left:0;z-index:30;min-width:155px;padding:5px;background:#fff;border:1px solid #d6e2ef;border-radius:8px;box-shadow:0 8px 24px rgba(25,57,95,.15)}
.mes-lookup-action-menu button{display:block;width:100%;padding:9px 10px;border:0;border-radius:5px;background:#fff;text-align:left;color:#25486f;font:inherit;font-size:12px;cursor:pointer}
.mes-lookup-action-menu button:hover{background:#edf4fc}
.mes-lookup-action-count{margin-left:auto;font-size:12px;color:#6b819b}

/* v35: polished pill buttons matching the supplied visual reference */
.mes-lookup-bottom-actions{background:#fafafa;border:1px solid #e3e3e3;border-radius:14px;padding:12px 16px;gap:8px}
.mes-lookup-bottom-actions .mes-lookup-action-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:35px;height:35px;padding:0 15px;border:1px solid #d5d5d5;border-radius:999px;background:#fff;color:#626262;font-family:inherit;font-size:13px;font-weight:400;letter-spacing:normal;line-height:1;box-shadow:0 1px 1px rgba(0,0,0,.025);transition:background .15s,border-color .15s,color .15s}
.mes-lookup-bottom-actions .mes-lookup-action-btn:hover:not(:disabled){background:#f4f6f8;border-color:#b8c4d0;color:#374b61}
.mes-lookup-bottom-actions .mes-lookup-action-btn:focus-visible{outline:2px solid #83a8db;outline-offset:2px}
.mes-lookup-bottom-actions .mes-lookup-action-btn:disabled{opacity:.5;cursor:not-allowed}
.mes-lookup-bottom-actions .mes-lookup-action-btn svg{flex-shrink:0;color:inherit}
.mes-lookup-action-count{font-size:12px;color:#89939f}

/* Compact per-item production progress in expanded order lookup */
.mes-app-root .mes-ecount-details .mes-lookup-line{grid-template-columns:35px 36px 75px minmax(150px,2fr) minmax(115px,1.45fr) 62px 56px 42px 60px 55px 75px 58px 91px minmax(90px,1fr) 62px}
.mes-app-root .mes-ecount-details.mes-field-details .mes-lookup-line{grid-template-columns:35px 36px 75px minmax(150px,2fr) minmax(115px,1.45fr) 62px 56px 42px 60px 91px minmax(90px,1fr) 62px}
.mes-app-root .mes-ecount-details .mes-line-progress-cell{justify-content:center;padding-left:4px;padding-right:4px}
.mes-line-progress{display:flex;align-items:center;justify-content:center;gap:5px;width:100%;white-space:nowrap}
.mes-line-progress-track{display:block;width:25px;height:4px;border-radius:99px;background:#e4ebf4;overflow:hidden;flex:none}
.mes-line-progress-track>span{display:block;height:100%;background:#2676c9;border-radius:99px}
.mes-line-progress-percent{font-size:10px;font-weight:600;color:#315b8d;font-variant-numeric:tabular-nums}
@media(max-width:1250px){.mes-app-root .mes-ecount-details .mes-lookup-line{grid-template-columns:30px 28px 65px minmax(120px,2fr) minmax(95px,1.4fr) 48px 44px 34px 46px 42px 55px 46px 78px minmax(65px,1fr) 56px}.mes-app-root .mes-ecount-details.mes-field-details .mes-lookup-line{grid-template-columns:30px 28px 65px minmax(120px,2fr) minmax(95px,1.4fr) 48px 44px 34px 46px 78px minmax(65px,1fr) 56px}}
@media(max-width:900px){.mes-app-root .mes-ecount-details .mes-lookup-line{min-width:1120px}.mes-app-root .mes-ecount-details.mes-field-details .mes-lookup-line{min-width:825px}}

/* On-demand per-line production stages in expanded order lookup */
.mes-lookup-detail-title{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.mes-content .mes-lookup-stage-toggle{background:#fff;border:1px solid #bcd1e9;border-radius:7px;padding:6px 11px;color:#2266a9;font-size:12px;font-weight:600;cursor:pointer}
.mes-content .mes-lookup-stage-toggle:hover{background:#eaf3fd}
.mes-lookup-stage-detail-row{background:#f7faff;border-bottom:1px solid #dce8f6;padding:12px 16px 14px 92px}
.mes-lookup-stage-detail-inner{border-left:0;padding-left:0}
.mes-lookup-stage-item-title{font-size:12px;font-weight:700;color:#294b70;margin-bottom:9px}
.mes-lookup-stage-item-title small{font-size:11px;font-weight:400;color:#7b8ea4;margin-left:7px}
.mes-lookup-stage-steps{display:flex;gap:9px;flex-wrap:wrap}
.mes-lookup-stage-step{display:grid;grid-template-columns:minmax(55px,auto) 70px 32px;gap:6px;align-items:center;padding:9px 11px;border:1px solid #dce6f2;border-radius:8px;background:#fff;min-width:210px}
.mes-lookup-stage-name{font-size:12px;font-weight:600;color:#385875}
.mes-lookup-stage-bar{height:5px;border-radius:9px;background:#e5edf6;overflow:hidden}
.mes-lookup-stage-bar>span{display:block;height:100%;background:#2877c8;border-radius:9px}
.mes-lookup-stage-step strong{font-size:11px;color:#2865a7;text-align:right}
.mes-lookup-stage-step small{grid-column:1/-1;color:#758ba4;font-size:11px}
.mes-lookup-stage-empty{font-size:12px;color:#71869f}
@media(max-width:700px){.mes-lookup-stage-detail-row{padding-left:16px}.mes-lookup-detail-title{gap:7px}}

/* v42 운영 대시보드 */
.mes-insights-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:18px 0 24px}.mes-insights-cards>div{border:1px solid #e1e8f1;border-radius:12px;background:#f8fbff;padding:16px;display:flex;flex-direction:column;gap:8px}.mes-insights-cards small{color:#64748b}.mes-insights-cards strong{font-size:23px;color:#193c6b}.mes-insights h3{margin:24px 0 12px}.mes-insights-table{overflow-x:auto}.mes-insights-table table{width:100%;border-collapse:collapse;min-width:680px}.mes-insights-table th,.mes-insights-table td{padding:11px 12px;text-align:left;border-bottom:1px solid #e7edf4;font-size:13px}.mes-insights-table th{background:#f5f8fc;color:#4c607a}.mes-insights-table button{font-size:12px;padding:7px 10px}.mes-risk-tag{display:inline-block;background:#fff1ed;color:#bb3b25;border-radius:20px;padding:4px 9px;font-weight:700;white-space:nowrap}.mes-ready-tag,.mes-wait-tag{display:inline-block;margin-left:7px;font-size:10px;font-weight:600;white-space:nowrap}.mes-ready-tag{color:#16805a}.mes-wait-tag{color:#8b6b30}@media(max-width:850px){.mes-insights-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
`}</style><div className={"mes-shell"+(sidebarCollapsed?" mes-sidebar-collapsed":"")+(sidebarOverlay?" mes-sidebar-overlay":"")}>{sidebarOverlay&&<div className="mes-sidebar-backdrop" onClick={()=>setSidebarOverlay(false)}/>}<aside className="mes-sidebar">
<div className="mes-brand"><button type="button" className="mes-brand-mark mes-brand-home" title="메인 화면(운영 대시보드)으로" aria-label="메인 화면(운영 대시보드)으로 이동" onClick={()=>{if(activeTab==='insights')closeAllLayers();setSidebarOverlay(false);setSearch('');setTab('insights');setMessage('')}}>TK</button><span>THEKEUL <b>MES</b></span>{(()=>{const folded=narrowNav()?!sidebarOverlay:sidebarCollapsed;return <button type="button" className="mes-sidebar-toggle" onClick={()=>narrowNav()?setSidebarOverlay(v=>!v):setSidebarCollapsed(v=>!v)} aria-label={folded?"왼쪽 메뉴 펼치기":"왼쪽 메뉴 접기"} title={folded?"메뉴 펼치기":"메뉴 접기"}>{folded?"❯":"❮"}</button>})()}</div>
<div className="mes-side-caption">생산 · 수주 · 출하 통합관리</div>
<div className="mes-nav-label">업무 메뉴</div>
<nav className="mes-side-nav">{(()=>{const dspReq=dispatches.filter(d=>d.status==='requested').length;
 const badge:Record<string,[number,string]>={tasks:[taskTodo,'아직 안 끝낸 받은 업무요청'],dispatch:[dspReq,'출고팀 확인 전 출고요청'],dispatch_sales:[salesTodo,'출고했는데 이카운트 판매로 아직 안 넘긴 것'],purchase:[purchaseCounts.req,'요청됨(아직 주문 안 한) 구매요청'],purchase_po:[purchaseCounts.late,'납품 요청일이 지났는데 다 안 들어온 구매발주서']};
 const mark=(n:number,title:string)=>n>0&&<em className="mes-nav-badge" title={title}>{n}</em>;
 const navBtn=(t:string,cls='')=><button type="button" key={t} className={(activeTab===t?'mes-nav-active ':'')+cls} data-short={({dashboard:'전체현황',insights:'대시보드',tasks:'업무요청',lookup:'발주서',queue:'작업대기',field_lookup:'현장발주',dispatch:'출고',calendar:'캘린더',work:'작업지시서',daily:'생산일보',order_import:'발주등록',sales_order:'주문서',admin:'생산승인',accounts:'계정관리',process_settings:'공정설정',finish:'후처리',purchase:'구매',purchase_po:'구매발주',purchase_vendor:'구매처',purchase_stats:'구매현황',dispatch_stats:'출고현황',dispatch_sales:'판매',stock:'재고',stock_items:'품목',outsource:'외주',prod_status:'생산현황',ecount_admin:'이카운트'} as any)[t]} title={sidebarCollapsed?navLabel[t]:undefined} onClick={()=>{if(t===activeTab)closeAllLayers();setSidebarOverlay(false);setSearch('');if(t==='dispatch')setDispatchStart('');setTab(t);setMessage('')}}><span className="mes-nav-icon">{({dashboard:<LayoutDashboard size={19} strokeWidth={1.9}/>,insights:<BarChart3 size={19} strokeWidth={1.9}/>,tasks:<BellRing size={19} strokeWidth={1.9}/>,lookup:<ClipboardList size={19} strokeWidth={1.9}/>,queue:<ListChecks size={19} strokeWidth={1.9}/>,field_lookup:<ClipboardCheck size={19} strokeWidth={1.9}/>,dispatch:<Truck size={19} strokeWidth={1.9}/>,calendar:<CalendarDays size={19} strokeWidth={1.9}/>,work:<Factory size={19} strokeWidth={1.9}/>,daily:<NotebookText size={19} strokeWidth={1.9}/>,order_import:<ClipboardPaste size={19} strokeWidth={1.9}/>,sales_order:<FilePlus2 size={19} strokeWidth={1.9}/>,admin:<FilePlus2 size={19} strokeWidth={1.9}/>,accounts:<UserCog size={19} strokeWidth={1.9}/>,process_settings:<Table2 size={19} strokeWidth={1.9}/>,finish:<PaintBucket size={19} strokeWidth={1.9}/>,purchase:<ShoppingCart size={19} strokeWidth={1.9}/>,purchase_po:<FileText size={17} strokeWidth={1.9}/>,purchase_vendor:<Building2 size={17} strokeWidth={1.9}/>,purchase_stats:<TrendingUp size={17} strokeWidth={1.9}/>,dispatch_stats:<TrendingUp size={17} strokeWidth={1.9}/>,dispatch_sales:<Receipt size={17} strokeWidth={1.9}/>,stock:<Boxes size={19} strokeWidth={1.9}/>,stock_items:<Tags size={17} strokeWidth={1.9}/>,outsource:<ArrowLeftRight size={19} strokeWidth={1.9}/>,prod_status:<Gauge size={19} strokeWidth={1.9}/>,ecount_admin:<ClipboardList size={19} strokeWidth={1.9}/>} as any)[t]}</span>{badge[t]&&mark(...badge[t])}<span>{navLabel[t]||t}</span></button>;
 const gIcon:Record<string,React.ReactNode>={order:<ClipboardList size={19} strokeWidth={1.9}/>,prod:<Factory size={19} strokeWidth={1.9}/>,ship:<Truck size={19} strokeWidth={1.9}/>,sale:<Receipt size={19} strokeWidth={1.9}/>,buy:<ShoppingCart size={19} strokeWidth={1.9}/>,stock:<Boxes size={19} strokeWidth={1.9}/>};
 return <>{nav.top.map(t=>navBtn(t,'mes-nav-top'))}{nav.groups.map(g=>{const open=!navClosed.includes(g.id),todo=g.tabs.filter(t=>badge[t]?.[0]>0);
  return <div className={'mes-nav-sec'+(open?'':' is-closed')} key={g.id}><button type="button" className={'mes-nav-group'+(g.tabs.includes(activeTab)?' is-in':'')+(open?' is-open':'')} aria-expanded={open} data-short={g.name+' ▾'} title={g.name+(open?' 메뉴 접기':' 메뉴 펼치기')} onClick={()=>{const flip=(v:string[])=>open?[...v.filter(x=>x!==g.id),g.id]:v.filter(x=>x!==g.id);setNavClosed(flip);saveClosed(flip(loadClosed()));}}><span className="mes-nav-icon">{gIcon[g.id]}</span>{!open&&mark(todo.reduce((n,t)=>n+badge[t][0],0),todo.map(t=>badge[t][1]).join(' + '))}<ChevronDown className="mes-nav-chev" size={15} strokeWidth={2} aria-hidden="true"/><span>{g.name}</span></button>{g.tabs.map(t=>navBtn(t,'mes-nav-item'))}</div>;})}{moreTabs.length>0&&<button type="button" className={'mes-nav-more'+(showMoreTabs?' is-open':'')} aria-expanded={showMoreTabs} data-short="더보기" title={sidebarCollapsed?'더보기':undefined} onClick={()=>{const next=!showMoreTabs;setNavMoreOpen(next);try{localStorage.setItem('mes-nav-more',next?'1':'0')}catch{}}}><span className="mes-nav-icon"><MoreHorizontal size={19} strokeWidth={1.9}/></span><span>{showMoreTabs?'더보기 접기':'더보기'}</span></button>}{(showMoreTabs?moreTabs:moreTabs.filter(t=>t===activeTab)).map(t=>navBtn(t))}</>})()}</nav>{isAdminRole&&!devPreview&&<button type="button" className="mes-nav-order-btn" data-short="메뉴순서" title="왼쪽 메뉴 순서 바꾸기(관리자)" onClick={()=>{setNavOrderDraft([...tabs]);setNavOrderOpen(true);}}><span className="mes-nav-icon"><ArrowUpDown size={17} strokeWidth={1.9}/></span><span>메뉴 순서</span></button>}
{canView&&<button type="button" className="mes-nav-order-btn" data-short="계정보기" title="직원을 골라 그 사람 화면으로 봅니다(관리자만)" onClick={()=>setViewOpen(true)}><span className="mes-nav-icon"><UserRound size={17} strokeWidth={1.9}/></span><span>계정별 화면 보기</span></button>}{!appInstalled&&<button type="button" className="mes-nav-order-btn" data-short="앱설치" title="홈 화면·바탕화면에 TK MES 앱 설치" onClick={openInstall}><span className="mes-nav-icon"><Download size={17} strokeWidth={1.9}/></span><span>앱 설치</span></button>}<div className="mes-sidebar-bottom"><div className="mes-user-badge"><span className="mes-avatar">{(profile.display_name||profile.role||'U').slice(0,1)}</span><span><b>{profile.display_name||profile.role}</b><small>{worker?stageNames[profile.stage||'']:profile.role==='production'?'생산관리':profile.dept||'생산관리 시스템'}</small></span></div><button className="mes-signout" onClick={()=>leave(db)}>로그아웃</button></div>
</aside>{navOrderOpen&&<div className="mes-nav-order-overlay" onClick={()=>!navOrderBusy&&setNavOrderOpen(false)}><div className="mes-nav-order-modal" role="dialog" aria-label="메뉴 순서 바꾸기" onClick={e=>e.stopPropagation()}>
 <h3>메뉴 순서 바꾸기</h3><p>묶음끼리, 또는 묶음 안에서 화살표로 위아래를 바꾸고 저장하세요. 모든 PC·계정에 같은 순서로 보입니다. (보이는 메뉴는 권한에 따라 다름)</p>
 <ol>{(()=>{const d=navLayout(tabs,navOrderDraft);const swap=<T,>(l:T[],i:number,k:number)=>{const n=[...l];[n[i],n[k]]=[n[k],n[i]];return n;};
  const row=(key:string,name:string,cls:string,i:number,len:number,move:(to:number)=>void)=><li key={key} className={cls}><span className="mes-nav-order-name">{name}</span><button type="button" className="secondary" aria-label={name+' 위로'} disabled={i===0} onClick={()=>move(i-1)}>▲</button><button type="button" className="secondary" aria-label={name+' 아래로'} disabled={i===len-1} onClick={()=>move(i+1)}>▼</button></li>;
  return <>{d.groups.map((g,i)=><React.Fragment key={g.id}>{row('g-'+g.id,g.name,'is-group',i,d.groups.length,to=>setNavOrderDraft(navFlat({...d,groups:swap(d.groups,i,to)})))}{g.tabs.map((t,k)=>row(t,navLabel[t]||t,'is-item',k,g.tabs.length,to=>setNavOrderDraft(navFlat({...d,groups:d.groups.map(x=>x===g?{...g,tabs:swap(g.tabs,k,to)}:x)}))))}</React.Fragment>)}{d.more.length>0&&<><li className="is-group"><span className="mes-nav-order-name">더보기 <small>맨 아래 고정</small></span></li>{d.more.map((t,k)=>row(t,navLabel[t]||t,'is-item',k,d.more.length,to=>setNavOrderDraft(navFlat({...d,more:swap(d.more,k,to)}))))}</>}</>;})()}</ol>
 <div className="mes-nav-order-actions"><button type="button" className="secondary" disabled={navOrderBusy||!navOrder} title="관리자가 정한 순서를 지우고 처음 순서로" onClick={async()=>{if(!db)return;setNavOrderBusy(true);const{error}=await db.rpc('set_mes_nav_order',{p_order:null});setNavOrderBusy(false);if(error){alert('되돌리지 못했습니다: '+error.message);return;}setNavOrder(null);setNavOrderOpen(false);}}>기본 순서로</button><span/><button type="button" className="secondary" disabled={navOrderBusy} onClick={()=>setNavOrderOpen(false)}>취소</button><button type="button" disabled={navOrderBusy} onClick={async()=>{if(!db)return;const order=[...navOrderDraft,...(navOrder||[]).filter(t=>!navOrderDraft.includes(t))];setNavOrderBusy(true);const{error}=await db.rpc('set_mes_nav_order',{p_order:order});setNavOrderBusy(false);if(error){alert('저장하지 못했습니다: '+error.message);return;}setNavOrder(order);setNavOrderOpen(false);}}>{navOrderBusy?'저장 중…':'저장'}</button></div>
</div></div>}<div className="mes-main"><div className="mes-topbar"><PhoneBack/><div><small>THEKEUL ENG / 업무관리</small><h1>{activeTab==='my'&&myScopeAll?'전체 발주':navLabel[activeTab]}</h1></div><div className="mes-topbar-right">{import.meta.env.DEV&&devQuickLogins.length>0&&<div className="mes-dev-role mes-dev-account" title="개발 단계 전용: 테스트 계정 바꾸기"><select aria-label="접속 계정" disabled={busy} value={devQuickLogins.find(a=>a.email===session?.user?.email)?.email||''} onChange={e=>{const a=devQuickLogins.find(x=>x.email===e.target.value);if(a)void devSwitch(a);}}>{!devQuickLogins.some(a=>a.email===session?.user?.email)&&<option value="">{session?.user?.email||'계정'}</option>}{devQuickLogins.map(a=><option key={a.email} value={a.email}>{a.label} 계정</option>)}</select></div>}{import.meta.env.DEV&&realProfile?.role==='admin'&&!viewUser&&<div className={'mes-dev-role'+(devPreview?' is-preview':'')} title="개발 단계 전용: 권한별 화면 미리보기 (DB 권한은 실제 계정 그대로)">
 <button type="button" className={'mes-dev-toggle'+(devPreview?'':' is-on')} aria-pressed={!devPreview} onClick={()=>{setDevRole(devPreview?'':'worker');setSearch('');setMessage('');}}>관리자 모드 {devPreview?'OFF':'ON'}</button>
 {devPreview&&<select aria-label="미리볼 권한" value={devRole} onChange={e=>setDevRole(e.target.value as 'sales'|'production'|'worker')}><option value="worker">작업자로 보기</option><option value="production">생산관리로 보기</option><option value="sales">영업으로 보기</option></select>}
 {devPreview&&devRole==='worker'&&<select aria-label="작업자 담당 공정" value={devStage} onChange={e=>setDevStage(e.target.value)}>{leafProcesses(allProcesses).map(p=>[p.code,p.name]).map(([k,v])=><option key={k} value={k}>{v} 담당</option>)}</select>}
 {!devPreview&&<button type="button" className="mes-dev-reset" disabled={busy} title="테스트 DB 전용: 모든 생산 실적과 출고 목록 삭제" onClick={()=>void devResetProduction()}>테스트: 생산 초기화</button>}
</div>}<span className="mes-live-dot"/> 실시간 데이터 <span className="mes-today">{new Date().toLocaleDateString('ko-KR',{year:'numeric',month:'long',day:'numeric',weekday:'short'})}</span><span id="ph-head-slot"/><PhoneHeadRight onRefresh={refresh} active={activeTab}/>{db&&<Alarm key={profile.user_id} db={db} canGo={alarmCan} go={alarmGo} onCount={setTaskTodo}/>}{db&&<><PushSettings db={db} userId={profile.user_id}/><QrScan/><PushOpen ready={allOrders.length>0} can={alarmCan} retry={refresh} deny={()=>setMessage('이 QR의 발주서를 열 수 없습니다. 취소·삭제됐거나 볼 수 있는 권한이 없는 건입니다.')} go={t=>{alarmGo(t);const n=(t as {notice?:string|null}).notice;if(n)void db.rpc('read_mes_notices',{p_ids:[n]}).then(()=>alarmChanged());}}/></>}</div></div><div className="mes-content mes-tab-enter" key={activeTab}><PhoneSearch tab={activeTab}/>{message&&<p className="alert" role="status">{message}</p>}
 {activeTab==='insights'&&!STAGE_MODE&&db&&<InsightsBoard taskTodo={taskTodo} db={db} orders={orders} lines={lines} dispatches={dispatches} ready={lineReadyMap} isShipped={(o,l)=>orderState(o as Order)==='shipped'||lineShipped(o as Order,l as Line)} onRefresh={refresh} purchaseLate={tabs.includes('purchase_po')?purchaseCounts:undefined} onGo={(t,view)=>{if(!tabs.includes(t))return;setSearch('');if(t==='purchase_po')setPurchaseStart(view||'');if(t==='finish'){const[ft,fk]=(view||'').split(':');setFinishStart({tab:ft==='away'||ft==='back'?ft:'send',kind:fk==='plate'||fk==='paint'?fk:undefined});}/* 누른 칸의 상태로 걸러진 채 열기(검색·기간·거래처는 비움, 담당자는 이번만 전체 — 대시보드 건수와 맞게) */if(t==='lookup'&&view){clearLookupFilters();setManagerSel({uid:viewUid,pick:'all',jump:true});setLookupView(view as typeof lookupView);}if(t==='dispatch')setDispatchStart(view||'');setTab(t)}} onOpenOrder={!tabs.includes('lookup')?undefined:a=>{const key=a.order_id?(cancellations[a.order_id]?(canPlanWork?'u:'+a.order_id:''):a.order_id):canPlanWork&&a.sales_order_id?'u:'+a.sales_order_id:'';if(!key)return;lookupDirty.current=false;setLookupEdit(null);setLookupOpen(key);setDashOrder(key);}}/>}
 {activeTab==='insights'&&STAGE_MODE&&<section className="mes-insights"><div className="row"><h2>운영 대시보드{worker&&<small className="mes-insights-scope"> · {stageNames[profile.stage||'']||'담당'} 공정 기준</small>}</h2><button type="button" className="secondary" onClick={refresh}>새로고침</button></div><p className="hint">등록된 납기일과 공정 실적을 바탕으로 계산한 참고 지표입니다. 출고 가능 여부는 최종 검수·재고 확인 전 확정값이 아닙니다.</p><div className="mes-insights-cards"><div><small>전체 발주서</small><strong>{myOrders.length}건</strong></div><div><small>납기 위험 발주서</small><strong>{myOrders.filter(o=>myRisk(o)).length}건</strong></div><div><small>생산 미완료 공정</small><strong>{myStages.filter(s=>{const l=lines.find(x=>x.id===s.line_id);return !!l&&sum(l.id,s.stage)<plan(l)}).length}건</strong></div><div><small>공정 완료 품목</small><strong>{myLines.filter(myLineDone).length}개</strong></div></div><h3>납기 위험 발주서</h3><div className="mes-insights-table"><table><thead><tr><th>발주번호</th><th>거래처 / 프로젝트</th><th>납기</th><th>공정 진행도</th><th>상태</th><th>확인</th></tr></thead><tbody>{myOrders.filter(o=>myRisk(o)).sort((a,b)=>(a.due_date||'').localeCompare(b.due_date||'')).map(o=><tr key={o.id}><td>{o.order_no}</td><td>{o.customer} / {o.project||'—'}</td><td>{o.due_date}</td><td>{myStats(o).percent}%</td><td><span className="mes-risk-tag">{myRisk(o)}</span></td><td><button type="button" className="secondary" onClick={()=>{setSearch('');setWorkOpen({id:o.id,stage:priorityGroups().find(g=>g.id===o.id)?.stages[0]?.[0]});setTab('work')}}>작업지시서</button></td></tr>)}</tbody></table>{!myOrders.some(o=>myRisk(o))&&<p className="hint">현재 납기 위험으로 분류된 발주서가 없습니다.</p>}</div><h3>생산 우선 확인 목록</h3><div className="mes-insights-table"><table><thead><tr><th>납기</th><th>발주번호</th><th>품목 (미완료)</th><th>확인</th></tr></thead><tbody>{priorityGroups().slice(0,30).map(g=><tr key={g.id}><td>{shortDate(g.order?.due_date)||'미정'}</td><td>{g.order?.order_no||'—'}</td><td>{g.items[0].item_name} {g.items[0].spec}{g.items.length>1&&<small className="mes-priority-more"> 외 {g.items.length-1}건</small>}</td><td><button type="button" className="secondary" onClick={()=>{setSearch('');setWorkOpen({id:g.id,stage:g.stages[0]?.[0]});setTab('work')}}>작업지시서</button></td></tr>)}</tbody></table>{!myLines.some(l=>myStages.some(s=>s.line_id===l.id&&sum(l.id,s.stage)<plan(l)))&&<p className="hint">현재 미완료 공정이 없습니다.</p>}</div><p className="hint">납기 위험 기준: 납기까지 2일 이하이며 등록된 공정 중 미완료 공정이 있는 발주서. 작업 우선순위는 납기일순 참고 목록이며 실제 현장 지시를 대체하지 않습니다.</p></section>}
 {activeTab==='dashboard'&&<section><div className="row"><h2>{openedOrder?'수주 상세':'수주 목록'}</h2><button className="secondary" onClick={refresh}>새로고침</button></div>
 {shipmentControls(orders.filter(o=>(o.order_no+' '+o.customer+' '+o.project).toLowerCase().includes(search.toLowerCase())))}
 {!openedOrder?<><div className="summary-grid"><div><small>전체 수주</small><strong>{orders.length}<em>건</em></strong></div><div><small>전체 품목</small><strong>{lines.length}<em>개</em></strong></div><div><small>진행 중 공정</small><strong>{stages.filter(s=>{const l=lines.find(l=>l.id===s.line_id);return !!l&&sum(l.id,s.stage)<plan(l)}).length}<em>건</em></strong></div></div><input placeholder="수주번호, 거래처, 현장명 검색" value={search} onChange={e=>setSearch(e.target.value)}/>{orders.filter(o=>(shipmentView==='all'||shipmentStatus(o)===shipmentView)&&(o.order_no+' '+o.customer+' '+o.project).toLowerCase().includes(search.toLowerCase())).map(o=>{const stats=orderStats(o);return <div className="shipment-order-row" key={o.id}>{canChangeShipment&&<input type="checkbox" aria-label={`${o.order_no} 발주서 선택`} checked={!!shipmentSelected[o.id]} onChange={e=>setShipmentSelected(prev=>({...prev,[o.id]:e.target.checked}))}/>}<button type="button" className="order-card" onClick={()=>{setOpenedOrder(o.id);setOrderFilter('all')}}><div className="row"><strong>{o.order_no}</strong><span>품목 {stats.items}개 <span className="order-arrow">›</span></span></div><p>{o.customer} · {o.project||'현장명 미등록'}</p><small>납기 {o.due_date||'미정'} · 생산 {stats.prod} / 재고 {stats.stock}</small><div className="order-progress"><div style={{width:stats.percent+'%'}}/></div><small>공정 완료 {stats.completed}/{stats.tasks} · {stats.percent}%</small></button></div>})}{orders.length===0&&<p>등록된 수주가 없습니다.</p>}</>:
 (()=>{const o=orders.find(o=>o.id===openedOrder);if(!o)return <button onClick={()=>setOpenedOrder(null)}>목록으로</button>;const ls=lines.filter(l=>l.order_id===o.id).sort((x,y)=>x.line_no-y.line_no),prod=ls.filter(l=>stages.some(s=>s.line_id===l.id));const shown=ls.filter(l=>orderFilter==='all'||(orderFilter==='production'?prod.some(p=>p.id===l.id):!prod.some(p=>p.id===l.id)));return <><button className="secondary" onClick={()=>setOpenedOrder(null)}>← 수주 목록</button><h2>{o.order_no}</h2><p>{o.customer} · {o.project||'현장명 미등록'}</p><p className="hint">납기 {o.due_date||'미정'} · 총 {ls.length}개 품목</p><AttachmentPanel orderId={o.id} canUpload={canAttach} title="발주서 공통 도면·사진" /><div className="detail-summary"><strong>수주 품목 {ls.length}개</strong><span>생산 {prod.length}개 · 재고 {ls.length-prod.length}개</span></div><div className="filter-buttons"><button className={orderFilter==='all'?'':'secondary'} onClick={()=>setOrderFilter('all')}>전체 {ls.length}</button><button className={orderFilter==='production'?'':'secondary'} onClick={()=>setOrderFilter('production')}>생산 {prod.length}</button><button className={orderFilter==='stock'?'':'secondary'} onClick={()=>setOrderFilter('stock')}>재고 {ls.length-prod.length}</button></div>{shown.map(l=>{const required=stages.filter(s=>s.line_id===l.id).sort((a,b)=>a.sort_order-b.sort_order);return <article className="detail-line" key={l.id}><div className="row"><strong><span className="detail-line-no">{l.line_no}</span> {l.item_name}</strong><span className="type-tag">{required.length?'생산':'재고'}</span></div><p>{l.spec} {l.thickness} {l.treatment}</p><AttachmentPanel orderId={o.id} lineId={l.id} canUpload={canAttach} title="품목별 도면·사진" compact /><small>수주 {Number(l.order_qty).toLocaleString()} {l.order_unit}{required.length?` / 생산계획 ${plan(l).toLocaleString()} ${l.production_unit}`:''}</small>{required.length?<div className="stages">{required.map(s=>{const done=sum(l.id,s.stage),total=plan(l);return <div className="stage" key={s.stage}><small>{stageNames[s.stage]||s.stage}</small><strong>{done.toLocaleString()} / {total.toLocaleString()}</strong><progress max={total} value={Math.min(done,total)}/><small>{done>=total?'완료':done>0?'진행 중':'미착수'}</small></div>})}</div>:<p className="hint">재고 품목 · 생산공정 없음 (재고 입출고 화면은 다음 단계에서 연결)</p>}</article>})}{!shown.length&&<p>해당하는 품목이 없습니다.</p>}</>})()}
 <p className="hint">생산실적은 공정별로 독립 집계합니다. 출하 가능수량은 이 화면에서 확정하지 않습니다.</p></section>}
 {(activeTab==='lookup'||activeTab==='field_lookup'||dashPopup)&&<section className={'order-lookup mes-lookup-section'+(dashPopup?' is-popup-only':'')}>
 <div className="row"><h2>{activeTab==='field_lookup'?'발주서 조회(현장용)':'발주서 조회'}</h2><button type="button" className="secondary" onClick={refresh}>새로고침</button></div>
 <p className="hint">이카운트 주문서조회처럼 발주서를 한눈에 비교할 수 있습니다. 행을 누르면 품목별 상세와 부분출고 선택이 펼쳐집니다.</p>
 <PhoneFilter cls="order-lookup mes-lookup-section" active={!!(lookupDateFrom||lookupDateTo)} reset={()=>{clearLookupFilters();setLookupView('all');managerFilter?.setPick('all');}}><div className="mes-lookup-tools mes-lookup-multifilter">
 <div className="mes-lookup-period-filter">
 <span className="mes-lookup-period-label">기간검색</span>
 <div className="mes-lookup-period-anchor">
 <button type="button" className={'mes-lookup-period-trigger'+(lookupPeriodOpen?' is-open':'')} aria-label="납기일 기간검색 달력 열기" aria-expanded={lookupPeriodOpen} onClick={()=>setLookupPeriodOpen(v=>!v)}><CalendarDays size={19} strokeWidth={1.9}/></button>
 {(lookupDateFrom||lookupDateTo)&&<span className="mes-lookup-period-value">{lookupDateFrom||'전체'} ~ {lookupDateTo||'전체'}</span>}
 {lookupPeriodOpen&&<div className="mes-lookup-period-popover">
 <div className="mes-lookup-period-popover-title"><CalendarDays size={16}/> 납기일 기간 선택</div>
 <label>시작일<input type="date" value={lookupDateFrom} max={lookupDateTo||undefined} onChange={e=>setLookupDateFrom(e.target.value)}/></label>
 <label>종료일<input type="date" value={lookupDateTo} min={lookupDateFrom||undefined} onChange={e=>setLookupDateTo(e.target.value)}/></label>
 <div className="mes-lookup-period-actions"><button type="button" className="secondary" onClick={()=>{setLookupDateFrom('');setLookupDateTo('')}}>기간 지우기</button><button type="button" onClick={()=>setLookupPeriodOpen(false)}>확인</button></div>
 </div>}
 </div>
 </div>
 <input aria-label="발주번호 검색" placeholder="발주번호 검색" value={lookupOrderNo} onChange={e=>setLookupOrderNo(e.target.value)}/>
 <input aria-label="거래처 검색" placeholder="거래처 검색" value={lookupCustomer} onChange={e=>setLookupCustomer(e.target.value)}/>
 <input aria-label="프로젝트 검색" placeholder="프로젝트 검색" value={lookupProject} onChange={e=>setLookupProject(e.target.value)}/>
 <input aria-label="품목 검색" placeholder="품목 검색" value={lookupItem} onChange={e=>setLookupItem(e.target.value)}/>

 <span>전체 {(orders.length+(canPlanWork?unissued.length:0)).toLocaleString()}건</span>
 </div></PhoneFilter>
 {shipmentControls(orders.filter(o=>(lookupHit(o) && customerPickOk(o.customer) && managerOk(o.our_contact) && String(o.order_no||'').toLowerCase().includes(lookupOrderNo.trim().toLowerCase()) && String(o.customer||'').toLowerCase().includes(lookupCustomer.trim().toLowerCase()) && String(o.project||'').toLowerCase().includes(lookupProject.trim().toLowerCase()) && (!lookupDateFrom || !!o.due_date && o.due_date>=lookupDateFrom) && (!lookupDateTo || !!o.due_date && o.due_date<=lookupDateTo) && (!lookupItem.trim() || lines.some(l=>l.order_id===o.id && (String(l.item_name||'')+' '+String(l.spec||'')).toLowerCase().includes(lookupItem.trim().toLowerCase()))))),true)}
 {(()=>{const visible=dashPopup?orders.filter(o=>o.id===lookupOpen):orders.filter(o=>(lookupView==='all'||orderState(o)===lookupView)&&(lookupHit(o) && customerPickOk(o.customer) && managerOk(o.our_contact) && String(o.order_no||'').toLowerCase().includes(lookupOrderNo.trim().toLowerCase()) && String(o.customer||'').toLowerCase().includes(lookupCustomer.trim().toLowerCase()) && String(o.project||'').toLowerCase().includes(lookupProject.trim().toLowerCase()) && (!lookupDateFrom || !!o.due_date && o.due_date>=lookupDateFrom) && (!lookupDateTo || !!o.due_date && o.due_date<=lookupDateTo) && (!lookupItem.trim() || lines.some(l=>l.order_id===o.id && (String(l.item_name||'')+' '+String(l.spec||'')).toLowerCase().includes(lookupItem.trim().toLowerCase()))))).sort((a,b)=>b.order_no.localeCompare(a.order_no));const uRows=dashPopup?unissued.filter(x=>'u:'+x.id===lookupOpen):activeTab==='lookup'&&canPlanWork?unissuedVisible().filter(r=>lookupView==='all'||unissuedState(r)===lookupView):[];const byDue=(x?:string|null,y?:string|null)=>lookupSort==='no'||(x||'')===(y||'')?0:!x?1:!y?-1:(lookupSort==='due'?1:-1)*x.localeCompare(y);const allRows:({k:'o';o:Order}|{k:'u';r:UnissuedRow})[]=[...visible.map(o=>({k:'o' as const,o})),...uRows.map(r=>({k:'u' as const,r}))].sort((a,b)=>(lookupGroupCustomer?((a.k==='o'?a.o.customer:a.r.customer)||'').localeCompare((b.k==='o'?b.o.customer:b.r.customer)||'','ko'):0)||byDue(a.k==='o'?a.o.due_date:a.r.due,b.k==='o'?b.o.due_date:b.r.due)||(b.k==='o'?b.o.order_no:b.r.order_no).localeCompare(a.k==='o'?a.o.order_no:a.r.order_no));const custOf=(x:typeof allRows[number])=>(x.k==='o'?x.o.customer:x.r.customer)||'거래처 미등록';const groupColors=new Map<string,string>();if(lookupGroupCustomer)for(const x of allRows){const c=custOf(x);if(!groupColors.has(c))groupColors.set(c,['#2f6bff','#f59e0b','#16a34a','#7c3aed','#db2777','#0d9488'][groupColors.size%6]);}const gStyle=(c:string)=>lookupGroupCustomer?({['--gc']:groupColors.get(c)} as React.CSSProperties):undefined;const groupHead=(index:number)=>{if(!lookupGroupCustomer)return null;const c=custOf(allRows[index]);if(index>0&&custOf(allRows[index-1])===c)return null;return <tr className="mes-lookup-group-row" key={'g:'+c} style={gStyle(c)}><td colSpan={7}><div className="mes-group-head"><span className="mes-group-pill">{c}<em>{allRows.filter(x=>custOf(x)===c).length}</em></span><span className="mes-group-line"/></div></td></tr>;};return <>
 <div className="mes-lookup-result">조회 결과 <strong>{allRows.length.toLocaleString()}</strong>건 <span>· {managerLabel(managerFilter)}{lookupGroupCustomer?'거래처별 · ':''}{lookupSort==='no'?'발주번호 최신순':lookupSorts[lookupSort]}</span></div>
 <div className="mes-lookup-scroll"><table className={"mes-lookup-table"+(lookupGroupCustomer?" is-grouped":"")}><colgroup><col style={{width: "62px"}}/><col style={{width: "108px"}}/><col style={{width: "92px"}}/><col style={{width: "180px"}}/><col style={{width: "28%"}}/><col/><col style={{width: "118px"}}/></colgroup><thead><tr><th className="mes-lookup-col-check">선택</th><th>발주번호</th><th>진행도</th><th>거래처명</th><th>프로젝트명</th><th>품목명(요약)</th><th>납기일자</th></tr></thead><tbody>{allRows.map((row,index)=>{const head=groupHead(index);if(row.k==='u')return head?<React.Fragment key={'uf:'+row.r.id}>{head}{unissuedRow(row.r,index,gStyle(custOf(row)))}</React.Fragment>:unissuedRow(row.r,index,gStyle(custOf(row)));const o=row.o;const ls=lines.filter(l=>l.order_id===o.id).sort((a,b)=>a.line_no-b.line_no);const expanded=lookupOpen===o.id;const eligible=ls.filter(l=>availableQty(l)>0);const progress=orderStats(o);const toggleDetail=()=>{if(expanded)closeLookup();else{lookupDirty.current=false;setLookupEdit(null);setLookupOpen(o.id);}};return <React.Fragment key={o.id}>{head}<tr onClick={toggleDetail} style={gStyle(custOf(row))} className={'mes-lookup-row '+(expanded?'is-open ':'')+(shipmentSelected[o.id]?'is-selected':'')}>
 <td className="mes-lookup-select-cell" onClick={e=>e.stopPropagation()}><button type="button" className={'mes-order-number-select'+(shipmentSelected[o.id]?' is-selected':'')} aria-label={`${index+1}번 ${o.order_no} 발주서 ${shipmentSelected[o.id]?'선택 해제':'선택'}`} aria-pressed={!!shipmentSelected[o.id]} title={`${index+1}번 발주서 선택`} disabled={!canPickOrder} onClick={()=>setShipmentSelected(prev=>({...prev,[o.id]:!prev[o.id]}))}>{index+1}</button></td>
 <td><button type="button" className="mes-lookup-link" aria-expanded={expanded} title="품목 상세 펼치기/접기" onClick={e=>{e.stopPropagation();toggleDetail();}}>{o.order_no}</button></td>
 <td className="mes-lookup-progress-cell">{stateBadge(orderState(o),orderState(o)==='in_progress'?<span className="mes-lookup-progress" title={`완료 ${progress.completed}/${progress.tasks}품목`}><span className="mes-lookup-progress-track" role="progressbar" aria-label={`${o.order_no} 완료율`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}><span style={{width:progress.percent+'%'}}/></span><strong>{progress.percent}%</strong><em className="ph-nm">{progress.completed}/{progress.tasks}</em></span>:'')}</td>
 <td className="mes-lookup-customer">{o.customer||'거래처 미등록'}</td><td className="mes-lookup-project" title={o.project||''}>{o.project||'—'}</td>
 <td className="mes-lookup-summary" title={ls.map(l=>l.item_name+' '+l.spec).join(' / ')}>{ls.length?`${ls[0].item_name}${ls[0].spec?' ['+ls[0].spec+']':''}${ls.length>1?' 외 '+(ls.length-1)+'건':''}`:'등록 품목 없음'}<OrderPurchaseChip info={orderPurchases.byOrder[o.id]}/></td><td className="mes-lookup-nowrap mes-lookup-due" title={o.due_date||''}>{shortDate(o.due_date)||'미정'}{activeTab==='lookup'&&orderState(o)!=='shipped'&&dueTag(o.due_date)}</td>
</tr>
 {expanded&&<tr className="mes-lookup-detail-row"><td colSpan={7} onClick={e=>{if(e.target===e.currentTarget)closeLookup();}}><div className="mes-lookup-detail" role="dialog" aria-label={o.order_no+' 발주서 상세'}><button type="button" className="mes-lookup-modal-close" aria-label="발주서 상세 닫기" title="닫기 (Esc)" onClick={closeLookup}>✕</button><div className="mes-lookup-detail-head"><div className="mes-lookup-detail-title"><span className="mes-lookup-detail-no">{o.order_no}</span><strong>{o.customer||'거래처 미등록'}<span className="mes-lookup-detail-project"> · {o.project||'프로젝트 미등록'}</span></strong>{o.due_date&&(()=>{const d=daysToDue(o.due_date);const done=o.shipment_status==='shipped';return <span className={'mes-lookup-detail-due'+(done?'':d!==null&&d<0?' is-late':d!==null&&d<=3?' is-soon':'')}><Clock size={13} strokeWidth={2.2} aria-hidden="true"/>납기 {shortDate(o.due_date)}{!done&&d!==null?(d<0?` · D+${-d}`:d===0?' · 오늘':` · D-${d}`):''}</span>})()}{STAGE_MODE&&lookupEdit!==o.id&&<button type="button" className="mes-lookup-stage-toggle" aria-expanded={!!lookupStageDetails[o.id]} onClick={()=>setLookupStageDetails(prev=>({...prev,[o.id]:!prev[o.id]}))}><BarChart3 size={15} strokeWidth={2} aria-hidden="true"/>{lookupStageDetails[o.id]?'진행도 상세닫기':'진행도 상세보기'}</button>}{lookupEdit!==o.id&&<button type="button" className="mes-lookup-edit-btn al-ask" title="이 발주서에 대해 직원에게 업무요청 보내기" onClick={()=>openTaskDialog({id:o.id,order_no:o.order_no,customer:o.customer||''})}><BellRing size={14} strokeWidth={2} aria-hidden="true"/>업무요청</button>}{!phone&&lookupEdit!==o.id&&<button type="button" className="mes-lookup-edit-btn al-ask" title="이 발주서 한 장 인쇄(QR 포함, 금액 없음)" onClick={()=>{if(!printOrderSheet(o,ls))setMessage('인쇄 창이 차단되었습니다. 브라우저 팝업을 허용해 주세요.');}}><Printer size={14} strokeWidth={2} aria-hidden="true"/>인쇄</button>}{canEditOrder&&lookupEdit!==o.id&&<button type="button" className="mes-lookup-edit-btn" title="발주서 정보·품목 수정 (PC)" onClick={()=>{setSalesPrice(null);setLookupEdit(o.id);}}><Pencil size={14} strokeWidth={2} aria-hidden="true"/>수정</button>}</div></div>{lookupEdit===o.id&&db?<OrderEditor db={db} order={o} lines={ls} stages={stages} names={stageNames} done={sum} ready={lineReadyMap} stageMode={STAGE_MODE} priced={lookupOpenHasPrices} priceOnly={!canEditOrder} focusPrice={salesPrice===o.id} onDirtyChange={d=>{lookupDirty.current=d;}} onCancel={()=>{lookupDirty.current=false;if(salesPrice===o.id)closeLookup();else setLookupEdit(null);}} onSaved={()=>{lookupDirty.current=false;setPriceKey(k=>k+1);if(salesPrice===o.id){setSalesPriceSaved(k=>k+1);setSalesKey(k=>k+1);closeLookup();}else setLookupEdit(null);void refresh();}}/>:<>{/* 위쪽 정보: 2026-12-21 사용자 선택 시안 G(OrderInfoCards) */}<OrderInfoCards db={db} orderId={o.id} customer={o.customer} project={o.project} customerContact={o.customer_contact} ourContact={o.our_contact} due={o.due_date} address={o.site_address} freight={o.freight_terms} remark={o.order_remark} special={o.special_note} shortDate={shortDate} daysToDue={daysToDue}/><div className="mes-lookup-items-head"><h4>품목<em>{ls.length}</em></h4><span>· 완료 {ls.filter(l=>!isShipCode(l.item_name)&&(STAGE_MODE?lineReady(l):!!lineReadyMap[l.id])).length} / {ls.filter(l=>!isShipCode(l.item_name)).length}{ls.length>0&&ls.every(l=>l.order_unit===ls[0].order_unit)?` · 합계 수량 ${ls.reduce((t,l)=>t+Number(l.order_qty||0),0).toLocaleString()} ${ls[0].order_unit||''}`:''}</span>{activeTab!=='field_lookup'&&lookupOpenHasPrices&&<button type="button" className={'mes-lookup-money-btn'+(lookupMoney?' is-on':'')} aria-pressed={lookupMoney} title="단가·공급가액·부가세 보기" onClick={()=>setLookupMoney(v=>!v)}>₩ 금액 {lookupMoney?'숨기기':'보기'}</button>}{canChangeShipment&&lookupEdit!==o.id&&<label className="mes-lookup-select-all"><input type="checkbox" checked={eligible.length>0&&eligible.every(l=>dispatchSelected[l.id])} onChange={e=>setOrderDispatchSelected(o,e.target.checked)}/> 이 발주서 전체 품목 선택</label>}{canChangeShipment&&lookupEdit!==o.id&&(()=>{const n=ls.filter(l=>dispatchSelected[l.id]&&availableQty(l)>0).length;return <button type="button" className="mes-lookup-dispatch-btn" disabled={!n} title={n?'고른 품목을 출고요청합니다':'출고요청할 품목을 체크하세요'} onClick={openDispatchRequest}><Truck size={15} strokeWidth={2} aria-hidden="true"/>선택 {n}품목 출고요청</button>})()}{canBuy&&activeTab==='lookup'&&lookupEdit!==o.id&&db&&(()=>{const picked=ls.filter(l=>dispatchSelected[l.id]&&availableQty(l)>0);return <><button type="button" className="mes-lookup-purchase-btn" disabled={!picked.length} title={picked.length?'고른 품목을 구매요청합니다':'구매요청할 품목 번호를 고르세요'} onClick={()=>setPurchaseOpen(true)}><ShoppingCart size={15} strokeWidth={2} aria-hidden="true"/>선택 {picked.length}품목 구매요청</button>{purchaseOpen&&picked.length>0&&<PurchaseRequestDialog db={db} order={o} lines={picked} stock={lookupStock} existing={lookupPurchases} userName={profile.display_name} onClose={()=>setPurchaseOpen(false)} onDone={n=>{setPurchaseOpen(false);setPurchaseKey(k=>k+1);setDispatchSelected({});setDispatchQty({});setMessage(`요청 ${n}품목을 올렸습니다. 왼쪽 메뉴 "구매"에서 볼 수 있습니다.`);}}/>}</>})()}</div><div className={"mes-lookup-detail-table mes-ecount-details "+(activeTab==='field_lookup'?'mes-field-details':/* PC 넓은 화면 정리(2026-12-21 시안 1, docs/mockup/lookup-wide.html): 빈 금액 열 숨김, 모든 품목 적요가 비면 적요 열도 숨김 */'is-tidy'+(ls.every(l=>!String(l.item_note||'').trim())?' no-note':'')+(lookupMoney&&lookupOpenHasPrices?' show-money':''))}><div className="mes-lookup-line mes-lookup-line-heading"><span>선택</span><span>번호</span><span>진행도</span><span>품목명</span><span>규격</span><span>두께</span><span>중량</span><span>단위</span><span>수량</span>{activeTab!=='field_lookup'&&<><span>재고</span><span>단가</span><span>공급가액</span><span>부가세</span></>}<span>납기일자</span><span>적요</span><span>도면</span></div>
 {ls.map(l=><React.Fragment key={l.id}><div className="mes-lookup-line"><span>{activeTab==="field_lookup"?<input type="checkbox" aria-label={`${l.item_name} 출고요청 선택`} disabled={!canChangeShipment||availableQty(l)<=0} checked={!!dispatchSelected[l.id]&&availableQty(l)>0} onChange={e=>setDispatchSelected(prev=>({...prev,[l.id]:e.target.checked}))}/>:(()=>{/* 발주서 조회 팝업: 목록의 번호 선택칸과 같은 모양(번호를 누르면 선택) */const on=!!dispatchSelected[l.id]&&availableQty(l)>0;return <button type="button" className={"mes-order-number-select mes-line-select"+(on?" is-selected":"")} aria-label={`${l.line_no}번 ${l.item_name} 출고요청 선택`} aria-pressed={on} title={availableQty(l)<=0?"출고요청할 수량이 없습니다":`${l.line_no}번 품목 선택`} disabled={!canPickLine||availableQty(l)<=0} onClick={()=>setDispatchSelected(prev=>({...prev,[l.id]:!on}))}>{l.line_no}</button>})()}</span><span>{l.line_no}</span><span className="mes-line-progress-cell">{isShipCode(l.item_name)?null:(()=>{const tasks=STAGE_MODE?stages.filter(st=>st.line_id===l.id):[l];const completed=STAGE_MODE?tasks.filter(st=>'stage' in st&&sum(l.id,st.stage)>=plan(l)).length:(lineReadyMap[l.id]?1:0);const percent=tasks.length?Math.round(completed/tasks.length*100):0;/* 품목이 다 되면 막대 대신 출고가능, 이미 출고된 품목은 완료(2026-12-16) */if(percent<100&&!lineShipped(o,l)&&(lookupStock[l.line_no]?.this_qty||0)>=Number(l.order_qty)&&Number(l.order_qty)>0)/* 전량 재고로 잡아 둔 품목: 출하가 완료 체크하기 전까지 재고있음(2026-12-21) */return <span className="mes-order-state is-stock" title="작업지시 때 전량 재고로 잡아 둔 품목입니다. 출하에서 포장 후 완료 체크하면 출고가능이 됩니다.">재고있음</span>;if(percent>=100||lineShipped(o,l)){const st=lineShipped(o,l)?'shipped':'ready';return <span className={'mes-order-state is-'+st}>{lookupStateName[st]}</span>;}return <span className="mes-line-progress" title={STAGE_MODE?`완료 공정 ${completed}/${tasks.length}`:'아직 완료 체크 전'}><span className="mes-line-progress-track"><span style={{width:percent+'%'}}/></span><span className="mes-line-progress-percent">{percent}%</span></span>})()}</span><span className="mes-lookup-line-name"><strong>{l.item_name}{noneReasons[l.id]&&<span className="mes-lookup-kind">{noneReasons[l.id]}</span>}</strong>{activeTab!=='field_lookup'&&<PurchaseTags list={lookupPurchases[l.id]}/>}{(()=>{const st=shipState(l);const noStage=!stages.some(s=>s.line_id===l.id);const r=lineReadyMap[l.id];return <><small className={st.ready?"mes-ready-tag":"mes-wait-tag"} title={r?`${r.name} · ${new Date(r.at).toLocaleString('ko-KR')}`:undefined}>{st.text}{r?` · ${r.name}`:''}</small>{STAGE_MODE&&noStage&&canProcessDispatch&&<button type="button" className="mes-ready-btn" disabled={readyBusy===l.id} onClick={e=>{e.stopPropagation();void toggleLineReady(l,!r)}}>{readyBusy===l.id?'저장 중…':r?'확인 취소':'준비 확인'}</button>}</>})()}</span><span>{l.spec||''}</span><span>{l.thickness||''}</span><span>{l.item_weight||''}</span><span>{l.order_unit||''}</span><span className="mes-number">{canChangeShipment&&dispatchSelected[l.id]&&availableQty(l)>0?<input type="number" className="mes-line-qty-input" aria-label={`${l.item_name} 출고요청 수량`} title={`출고요청 수량 (주문 ${Number(l.order_qty).toLocaleString()}, 최대 ${availableQty(l).toLocaleString()} ${l.order_unit||''})`} step="any" min="0.001" max={availableQty(l)} value={dispatchQty[l.id]??String(availableQty(l))} onChange={e=>setDispatchQty(prev=>({...prev,[l.id]:e.target.value}))}/>:Number(l.order_qty).toLocaleString()}</span>{activeTab!=='field_lookup'&&<><StockCell row={lookupStock[l.line_no]} qty={Number(l.order_qty)} share={shareStock(lookupStock,Object.fromEntries(ls.map(x=>[x.line_no,Number(x.order_qty)])))[l.line_no]}/>{(()=>{const p=lookupPrices[l.id];return <><span className="mes-money">{p?.unit_price?unitWon(p.unit_price):''}</span><span className="mes-money">{p?.amount?won(p.amount):''}</span><span className="mes-money">{p?.amount?won(vatOf(p.amount)):''}</span></>;})()}</>}<span title={o.due_date||''}>{shortDate(o.due_date)||''}</span><span>{l.item_note||''}</span><span className="mes-lookup-drawing-cell"><AttachmentPanel orderId={o.id} lineId={l.id} canUpload={false} title="품목별 도면" compact viewOnly /></span></div>
 {STAGE_MODE&&lookupStageDetails[o.id]&&<div className="mes-lookup-stage-detail-row"><div className="mes-lookup-stage-detail-inner"><div className="mes-lookup-stage-item-title">{l.line_no}번 · {l.item_name} <small>{l.spec||''}</small></div>{(()=>{const tasks=stages.filter(st=>st.line_id===l.id).sort((a,b)=>a.sort_order-b.sort_order);const total=plan(l);return tasks.length?<div className="mes-lookup-stage-steps">{tasks.map(st=>{const done=sum(l.id,st.stage);const pct=total>0?Math.min(100,Math.round(done/total*100)):0;return <div className="mes-lookup-stage-step" key={st.stage}><span className="mes-lookup-stage-name">{stageNames[st.stage]||st.stage}</span><span className="mes-lookup-stage-bar"><span style={{width:pct+'%'}}/></span><strong>{pct}%</strong><small>{done.toLocaleString()} / {total.toLocaleString()} {l.production_unit}</small></div>})}</div>:<span className="mes-lookup-stage-empty">등록된 생산공정이 없습니다.{noneReasons[l.id]?` (공정 없음 · ${noneReasons[l.id]})`:''}</span>})()}</div></div>}</React.Fragment>)}
 {activeTab!=='field_lookup'&&lookupMoney&&lookupOpenHasPrices&&(()=>{const sup=ls.reduce((t,l)=>t+(lookupPrices[l.id]?.amount||0),0),vat=ls.reduce((t,l)=>t+vatOf(lookupPrices[l.id]?.amount||0),0);return <div className="mes-lookup-line mes-lookup-money-total"><span/><span/><span/><span>합계</span><span/><span/><span/><span/><span/><span/><span/><span className="mes-money">{sup?won(sup):''}</span><span className="mes-money">{sup?won(vat):''}</span><span className="mes-money-sum">{sup?`총 ₩${won(sup+vat)}`:''}</span><span/><span/></div>;})()}{!ls.length&&<p className="hint">등록된 품목이 없습니다.</p>}</div><AttachmentPanel orderId={o.id} canUpload={false} title="발주서 공통 도면·사진" compact viewOnly /></>}</div></td></tr>}</React.Fragment>})}</tbody></table></div>
 {!allRows.length&&<p className="mes-lookup-empty">해당하는 발주서가 없습니다.</p>}
 {activeTab==='lookup'&&<div className="mes-lookup-bottom-actions">
 <div className="mes-lookup-bottom-menu">
 <button type="button" className="mes-lookup-action-btn" disabled={!canChangeShipment||shipmentBusy||!visible.some(o=>shipmentSelected[o.id])} aria-expanded={lookupStatusMenuOpen} onClick={()=>setLookupStatusMenuOpen(v=>!v)}>진행상태 변경 <ChevronDown size={15} strokeWidth={1.8} aria-hidden="true"/></button>
 {lookupStatusMenuOpen&&<div className="mes-lookup-action-menu">
 <button type="button" disabled={shipmentBusy} onClick={()=>{setLookupStatusMenuOpen(false);changeShipmentStatus('in_progress')}}>진행중으로 변경</button>
 <button type="button" disabled={shipmentBusy} onClick={()=>{setLookupStatusMenuOpen(false);changeShipmentStatus('shipped')}}>완료로 변경</button>
 </div>}
 </div>
 <button type="button" className="mes-lookup-action-btn" disabled={!visible.some(o=>shipmentSelected[o.id])} onClick={()=>printLookupOrders(visible.filter(o=>shipmentSelected[o.id]))}><Printer size={16} strokeWidth={1.7} aria-hidden="true"/> 인쇄</button>
 <button type="button" className="mes-lookup-action-btn" disabled={!visible.some(o=>shipmentSelected[o.id])} onClick={()=>exportLookupExcel(visible.filter(o=>shipmentSelected[o.id]))}><Table2 size={16} strokeWidth={1.7} aria-hidden="true"/> Excel</button>
 <span className="mes-lookup-action-count">선택 {visible.filter(o=>shipmentSelected[o.id]).length}건</span>
 </div>}

 </>})()}
 </section>}
 {activeTab==='tasks'&&db&&<TaskBoard db={db} onOpenOrder={tabs.includes('lookup')||tabs.includes('work')?id=>alarmGo({kind:'task',order_id:id}):undefined}/>}
 {activeTab==='calendar'&&<CalendarPage orders={orders} lines={lines} onRefresh={refresh} onOpenOrder={(o)=>{setLookupOrderNo(o.order_no);setLookupOpen(o.id);setTab('lookup')}}/>}
 {(activeTab==='dispatch'||activeTab==='dispatch_stats')&&db&&<DispatchBoard key={dispatchStart} view={activeTab==='dispatch_stats'?'stats':'list'} start={dispatchStart} db={db} dispatches={dispatches} orders={allOrders} lines={allLines} cancellations={cancellations} role={profile.role} canDelete={canDeleteOrder} canInvoice={can('dispatch.invoice')} userId={profile.user_id} canProcess={canProcessDispatch} canRequest={canChangeShipment} refresh={refresh} onMessage={setMessage}/>}
 {activeTab==='stock_in'&&db&&<PhoneStockIn db={db} itemNames={allLines.map(l=>l.item_name)}/>}
 {activeTab==='ship'&&can('stock.move')&&<button type="button" className="ks-open" onClick={()=>setTab('stock_in')}><Plus size={21} strokeWidth={2.4}/> 재고 넣기<small>남은 것·반품을 그림으로 골라 넣기</small></button>}
 {(activeTab==='my'||activeTab==='ship')&&db&&<DispatchBoard key={'home-'+activeTab} home sales={salesHome} view="list" db={db} dispatches={dispatches} orders={allOrders} lines={allLines} cancellations={cancellations} role={profile.role} canDelete={canDeleteOrder} canInvoice={can('dispatch.invoice')} userId={profile.user_id} canProcess={activeTab==='ship'&&canProcessDispatch} canRequest={canChangeShipment} refresh={refresh} onMessage={setMessage}/>}
 {finishWarn&&<FinishShipWarning issues={finishWarn} total={chosenCount} orderNo={l=>allOrders.find(o=>o.id===l.order_id)?.order_no||''} onClose={()=>setFinishWarn(null)} onAll={()=>{setFinishWarn(null);openDispatchModal(chosenLines);}} onRest={()=>{const off=new Set(finishWarn.map(x=>x.l.id)),rest=chosenLines.filter(l=>!off.has(l.id));setDispatchSelected(Object.fromEntries(rest.map(l=>[l.id,true])));setFinishWarn(null);openDispatchModal(rest);}}/>}
 {dispatchModal&&(()=>{
  // 출고요청 등록 창(2026-12-17 사용자 요청: 출고관리 새 모양과 같게, 배차는 당착/야상 먼저 고르고 하차 날짜·시간(분까지), 주소는 발주서 현장 주소를 기본으로)
  const unloadDate=dispatchUnload.slice(0,10),unloadTime=dispatchUnload.slice(11,16);
  const setUnload=(d:string,t:string)=>setDispatchUnload(d?`${d}T${t||'00:00'}`:'');
  const close=()=>{if(!dispatchSaving)setDispatchModal(false);};
  return <div className="dispatch-overlay dlr" role="presentation" onClick={close}><div className="dlr-pop" role="dialog" aria-modal="true" aria-label="출고요청 등록" onClick={e=>e.stopPropagation()}>
  <div className="dlr-h"><div><h3>출고요청</h3><p>선택 {chosenCount}품목 · 요청수량은 발주서 조회에서 바꿀 수 있습니다.</p></div><button type="button" className="secondary dlr-x" aria-label="닫기" onClick={close}>✕</button></div>
  <div className="dlr-b">
   <span className="dlr-seg" role="group" aria-label="출고요청 등록 방식"><button type="button" className={dispatchRequestMode==='new'?'on':''} aria-pressed={dispatchRequestMode==='new'} onClick={()=>setDispatchRequestMode('new')}>신규요청</button><button type="button" className={dispatchRequestMode==='add'?'on':''} aria-pressed={dispatchRequestMode==='add'} onClick={()=>setDispatchRequestMode('add')}>기존 요청에 추가</button></span>
   {dispatchRequestMode==='add'?<>
    <label className="dlr-f"><span>연결할 출고요청</span><select value={dispatchTargetId} onChange={e=>setDispatchTargetId(e.target.value)}><option value="">기존 요청을 선택하세요</option>{dispatches.filter(d=>d.status==='requested').map(d=><option key={d.id} value={d.id}>{new Date(d.created_at).toLocaleString('ko-KR')} · {Array.from(new Set((d.dispatch_request_items||[]).map(i=>{const l=allLines.find(x=>x.id===i.line_id);const o=l&&allOrders.find(x=>x.id===l.order_id);return o?`${o.order_no} · ${o.customer||'거래처 미등록'} - ${o.project||'프로젝트 미등록'}`:null}).filter((v):v is string=>!!v))).join(' / ')||'연결된 발주서 정보 없음'}</option>)}</select></label>
    {dispatchTargetId&&(()=>{const d=dispatches.find(x=>x.id===dispatchTargetId);return d?<dl className="dlr-preview"><dt>출고방식</dt><dd><span className={'dlr-pill '+methodClass(d)}>{methodName(d)}</span></dd><dt>배송지</dt><dd>{d.address}</dd>{isCarry(d.method)?<><dt>{dayWord(d.method)}</dt><dd>{d.unload_type?d.unload_type+' · ':''}{d.unload_at?new Date(d.unload_at).toLocaleString('ko-KR',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'미정'}</dd></>:<><dt>발화주</dt><dd>{d.sender_info}</dd><dt>수화주</dt><dd>{d.recipient_info}</dd></>}<dt/><dd className="dlr-hint">기존 요청의 배송정보는 그대로 유지됩니다.</dd></dl>:null})()}
   </>:<>
    <div className="dlr-methods" role="group" aria-label="출고방식">{([['vehicle','배차출고','우리 차·용차로 현장 배송'],['parcel','택배·화물출고','현불·착불 택배·화물'],['deliver','직납','거래처로 바로 납품'],['powder','분체사업부 입고','분체사업부로 보냄']] as [DispatchMethod,string,string][]).map(([k,t,s])=><button key={k} type="button" className={'is-'+k+(dispatchMethod===k?' on':'')} aria-pressed={dispatchMethod===k} onClick={()=>pickDispatchMethod(k)}><b>{t}</b><small>{s}</small></button>)}</div>
    {dispatchMethod==='parcel'&&<>
     <div className="dlr-f"><span>출고유형</span><span className="dlr-seg" role="group" aria-label="출고유형">{['현불택배','착불택배','현불화물','착불화물'].map(v=><button key={v} type="button" className={dispatchParcel===v?'on':''} aria-pressed={dispatchParcel===v} onClick={()=>setDispatchParcel(v)}>{v}</button>)}</span></div>
     <div className="dlr-two"><label className="dlr-f"><span>발화주 정보</span><textarea value={dispatchSender} onChange={e=>setDispatchSender(e.target.value)} placeholder="업체명 / 담당자 / 연락처"/></label><label className="dlr-f"><span>수화주 정보</span><textarea value={dispatchRecipient} onChange={e=>setDispatchRecipient(e.target.value)} placeholder="업체명 / 담당자 / 연락처"/></label></div>
    </>}
    <label className="dlr-f"><span>{dispatchMethod==='powder'?'입고 장소':dispatchMethod==='deliver'?'납품 주소':'배송 주소지'}{dispatchAddressFrom&&<em>{dispatchAddressFrom}</em>}</span><textarea value={dispatchAddress} onChange={e=>{setDispatchAddress(e.target.value);setDispatchAddressFrom('');}} placeholder="배송받을 주소를 입력하세요"/></label>
    {(dispatchMethod==='deliver'||dispatchMethod==='powder')&&<div className="dlr-f"><span>{dayWord(dispatchMethod)} 날짜 · 시간</span><div className="dlr-when"><input type="date" aria-label={dayWord(dispatchMethod)+' 날짜'} value={unloadDate} onChange={e=>setUnload(e.target.value,unloadTime)}/><input type="time" aria-label={dayWord(dispatchMethod)+' 시각'} step={600} value={unloadTime==='00:00'?'':unloadTime} disabled={!unloadDate} onChange={e=>setUnload(unloadDate,e.target.value.slice(0,5))}/><em className="dlr-opt">시간은 안 정해도 됩니다</em></div></div>}
    {dispatchMethod==='vehicle'&&<>
     <div className="dlr-f"><span>도착 구분</span><span className="dlr-seg is-big" role="group" aria-label="도착 구분">{([['당착','당일 도착'],['야상','야간 상차']] as const).map(([v,t])=><button key={v} type="button" className={dispatchUnloadType===v?'on':''} aria-pressed={dispatchUnloadType===v} onClick={()=>setDispatchUnloadType(v)}><b>{v}</b><small>{t}</small></button>)}</span></div>
     <div className="dlr-f"><span>하차 일시</span><div className={'dlr-when'+(dispatchUnloadType?'':' is-off')}><input type="date" aria-label="하차 날짜" value={unloadDate} disabled={!dispatchUnloadType} onChange={e=>setUnload(e.target.value,unloadTime)}/><input type="time" aria-label="하차 시각(시:분)" step={600} value={unloadTime} disabled={!dispatchUnloadType||!unloadDate} onChange={e=>setUnload(unloadDate,e.target.value.slice(0,5))}/>{!dispatchUnloadType&&<small>도착 구분을 먼저 고르세요</small>}</div></div>
    </>}
   </>}
  </div>
  <div className="dlr-f-actions"><button type="button" className="secondary" disabled={dispatchSaving} onClick={close}>취소</button><button type="button" disabled={dispatchSaving||(dispatchRequestMode==='add'&&!dispatchTargetId)} onClick={sendDispatchRequest}>{dispatchSaving?'등록 중…':dispatchRequestMode==='add'?'기존 요청에 추가':'출고요청 등록'}</button></div>
 </div></div>;})()}
 {activeTab==='daily'&&<ProductionDaily db={db} names={stageNames} myStage={profile.role==='worker'?profile.stage:null} isOrderComplete={id=>{const o=allOrders.find(x=>x.id===id);if(!o)return false;const st=orderStats(o);return st.tasks>0&&st.completed>=st.tasks;}} onOpenOrder={(id,st)=>{setSearch('');setWorkOpen({id,stage:st});setTab('work');}}/>}
 {activeTab==='queue'&&<WorkQueue db={db} isAdmin={isAdmin} onInstructed={refresh} onOpenWork={id=>{const order=Object.keys(stageNames);const st=stages.filter(x=>lines.some(l=>l.id===x.line_id&&l.order_id===id)).map(x=>x.stage).sort((a,b)=>order.indexOf(a)-order.indexOf(b))[0];setSearch('');setWorkOpen({id,stage:st});setTab('work');}}/>}
 {activeTab==='work'&&<FieldWorkOrder db={db} managers={managerFilter} linePurchases={orderPurchases.byLine} stockUse={stockUseMap} doneMode={STAGE_MODE?undefined:{ready:lineReadyMap,canCheck:canProcessDispatch,setReady:setLinesReady}} onDelete={isAdmin?ids=>deleteOrders(orders.filter(o=>ids.includes(o.id))):undefined} canPrint={can('work.print')} onReturn={canInstruct?ids=>returnOrders(orders.filter(o=>ids.includes(o.id))):undefined} key={profile.user_id+profile.role+(profile.stage||'')} orders={orders} lines={lines} matchingLines={visible}
  stages={stages} names={fieldStageNames} corrections={corrections} worker={worker} assignedStage={profile.stage} workNotes={workNotes} noneReasons={noneReasons} initialOrderId={workOpen?.id} initialStage={workOpen?.stage}
  search={search} onSearch={setSearch} done={sum} remaining={remainingFor} record={saveEntry} refresh={refresh} actors={fieldActors}
  correct={async(line,stage,quantity,reason,actor)=>{
   const {error}=actor?await db.rpc('correct_production_by',{p_line_id:line.id,p_stage:stage,p_qty:quantity,p_reason:reason,p_workstation_id:actor.workstationId,p_worker_id:actor.workerId}):await db.rpc('correct_production',{p_line_id:line.id,p_stage:stage,p_qty:quantity,p_reason:reason});
   if(error)throw new Error(error.message);
  }}/>} 
 {activeTab==='order_import'&&<EcountOrderImport db={db} onDone={()=>{void refresh();setTab('lookup');}}/>}
 {activeTab==='sales_order'&&<SalesOrderPage db={db} role={profile.role==='staff'?'sales':profile.role} onPrepareWork={profile.role==='admin'?header=>{setApprovalOrder(header.number);setAdminView('production');setTab('admin')}:undefined}/>}
 {activeTab==='admin'&&<ProductionApproval key={profile.user_id} db={db} initialOrder={approvalOrder} userId={profile.user_id} userName={profile.display_name} onApproved={refresh}/>}
 {activeTab==='process_settings'&&db&&<ProcessSettings db={db}/>}
 {activeTab==='accounts'&&db&&profile.role==='admin'&&<UserAccounts db={db} onView={()=>setViewOpen(true)}/>}
 {!activeTab&&<section className="order-lookup"><h2>볼 수 있는 메뉴가 없습니다</h2><p className="hint">관리자에게 권한을 켜 달라고 요청하세요.</p></section>}
 {activeTab==='prod_status'&&db&&<ProductionStatus db={db} orders={orders} lines={lines} stages={stages} done={sum} onOpenWork={id=>{const st=stages.filter(x=>lines.some(l=>l.id===x.line_id&&l.order_id===id)).sort((a,b)=>a.sort_order-b.sort_order)[0]?.stage;setSearch('');setWorkOpen({id,stage:st});setTab('work');}}/>}
 {activeTab==='dispatch_sales'&&db&&<SalesHandoff db={db} priceSaved={salesPriceSaved} onPrice={!tabs.includes('lookup')?undefined:id=>{/* 발주서 팝업을 수정 상태로. 취소된 발주서·좁은 화면(수정창은 PC용)은 작은 입력창으로 */if(cancellations[id]||!orders.some(o=>o.id===id)||!window.matchMedia('(min-width:1100px)').matches)return false;lookupDirty.current=false;setSalesPrice(id);setLookupEdit(id);setLookupOpen(id);setDashOrder(id);return true;}} onChanged={()=>setSalesKey(k=>k+1)} onOpenOrder={!tabs.includes('lookup')?undefined:id=>{const key=cancellations[id]?(canPlanWork?'u:'+id:''):id;if(!key)return;lookupDirty.current=false;setLookupEdit(null);setLookupOpen(key);setDashOrder(key);}}/>}
 {(activeTab==='purchase'||PURCHASE_SUBS.includes(activeTab))&&db&&<PurchaseBoard view={activeTab==='purchase_po'?'po':activeTab==='purchase_vendor'?'vendor':activeTab==='purchase_stats'?'stats':'req'} start={purchaseStart} onGo={(t,v)=>{setPurchaseStart(v||'');setTab(t);}} onChanged={()=>setPurchaseKey(k=>k+1)} db={db} canManage={can('purchase.order')} canVendor={can('purchase.vendor')} canAsk={canBuy} userId={profile.user_id} onOpenOrder={!tabs.includes('lookup')?undefined:id=>{/* 구매 메뉴 위에 발주서 팝업만(대시보드·후처리와 같은 방식). 발주서 조회 검색칸은 건드리지 않음(2026-12-22 사용자 요청) */const key=cancellations[id]?(canPlanWork?'u:'+id:''):id;if(!key)return;lookupDirty.current=false;setLookupEdit(null);setLookupOpen(key);setDashOrder(key);}}/>}
 {activeTab==='stock'&&db&&<StockBoard db={db} canEdit={can('stock.move')} orders={allOrders} lines={allLines} cancelled={cancellations} onChanged={()=>void refresh()} onOpenMaster={can('stock.items')?id=>{setStockMasterFocus(id||null);setTab('stock_items');}:undefined} renderPurchase={canBuy?close=><StockPurchaseDialog db={db} onClose={()=>close()} onDone={msg=>{close(msg);setPurchaseKey(k=>k+1);}}/>:undefined}/>}
 {activeTab==='stock_items'&&db&&<StockItemMaster db={db} canEdit={can('stock.items')} focusId={stockMasterFocus} onFocusDone={()=>setStockMasterFocus(null)}/>}
 {instructDlg&&db&&<StockInstructDialog db={db} targets={instructDlg.targets} skipped={instructDlg.skipped} onCancel={()=>setInstructDlg(null)} onConfirm={use=>void runInstruct(instructDlg.targets,use)}/>}
 {activeTab==='finish'&&db&&<FinishBoard startTab={finishStart.tab} startKind={finishStart.kind} db={db} orders={allOrders} lines={allLines} cancelled={cancellations} ready={lineReadyMap} isShipped={(o,l)=>orderState(o as Order)==='shipped'||lineShipped(o as Order,l as Line)} shortDate={shortDate} dueTag={dueTag} onOpenOrder={!tabs.includes('lookup')?undefined:id=>{const key=cancellations[id]?(canPlanWork?'u:'+id:''):id;if(!key)return;lookupDirty.current=false;setLookupEdit(null);setLookupOpen(key);setDashOrder(key);}}/>}
 {activeTab==='outsource'&&db&&<OutsourceBoard db={db} orders={orders} lines={lines} stages={stages} done={sum} actors={fieldActors} canWriteStage={canWriteStageUi} refresh={refresh} onOpenDispatch={()=>setTab('dispatch')}/>}
 {activeTab==='ecount_admin'&&<section>
 <div className="ecount-integration"><h2>이카운트 연동관리</h2>
 <h3>주문서 API 전송 전 검증 (미리보기 전용)</h3>
 <p className="hint">현재 MES에는 이카운트 거래처코드·품목코드·창고코드와 판매단가가 저장되지 않습니다. 이 화면은 코드를 임시 입력해 주문서 형식만 검증하며, 이카운트로 전송하거나 데이터를 저장하지 않습니다. 단가/공급가액/부가세는 전송하지 않습니다.</p>
 <div className="form"><label>MES 발주서<select value={ecountPreviewOrderId} onChange={e=>{setEcountPreviewOrderId(e.target.value);setEcountPreviewResult('')}}><option value="">발주서를 선택하세요</option>{orders.map(o=><option key={o.id} value={o.id}>{o.order_no} · {o.customer}</option>)}</select></label>
 <label>이카운트 거래처코드<input value={ecountPreviewCustomerCode} onChange={e=>setEcountPreviewCustomerCode(e.target.value)} placeholder="ERP 거래처코드"/></label>
 <label>이카운트 출하창고코드<input value={ecountPreviewWarehouseCode} onChange={e=>setEcountPreviewWarehouseCode(e.target.value)} placeholder="ERP 창고코드"/></label>
 <label>이카운트 품목코드 (품목 순서대로 한 줄에 하나씩)<textarea rows={4} value={ecountPreviewProductCodes} onChange={e=>setEcountPreviewProductCodes(e.target.value)} placeholder="첫 번째 품목코드&#10;두 번째 품목코드"/></label>
 <button type="button" className="secondary" onClick={generateEcountPreview}>주문서 전송 형식 검증 (API 호출 없음)</button>
 {ecountPreviewResult&&<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:360,overflow:'auto'}}>{ecountPreviewResult}</pre>}</div>
 <p className="hint">ZONE 확인 완료: AC / .ecount.com · 기존 ZONE 1회 조회는 종료되었습니다. 다시 누르지 마세요.</p>
 <div className="row"><strong>회사코드 633158</strong><button type="button" className="secondary" disabled title="ZONE 조회는 이미 성공했으며 DB에서 잠겼습니다.">ZONE 조회 완료 (잠금)</button></div>
 <h3>로그인 API 1회 진단 (관리자 전용)</h3>
 <p className="hint">먼저 상태 조회를 눌러 보호장치를 확인하세요. 상태 조회는 이카운트 API를 호출하지 않습니다.</p>
 <div className="row"><button type="button" className="secondary" disabled={ecountLoginBusy} onClick={checkEcountLoginStatus}>{ecountLoginBusy?'처리 중…':'로그인 잠금 상태 조회'}</button></div>
 {ecountLoginStatus&&<div className="hint" role="status"><strong>환경변수:</strong> {ecountLoginStatus.enabled?'활성':'비활성'} · <strong>DB:</strong> {ecountLoginStatus.guard.gate} · <strong>호출 기록:</strong> {ecountLoginStatus.guard.attempts}/{ecountLoginStatus.guard.allowed_attempts}회</div>}
 {ecountLoginStatus?.history?.length? <p className="hint">최근 기록: {ecountLoginStatus.history[0].outcome} · HTTP {ecountLoginStatus.history[0].upstream_http_status??'-'} · API 상태 {ecountLoginStatus.history[0].api_status??'-'} · 오류코드 {ecountLoginStatus.history[0].api_error_code??'-'}</p>:null}
 {ecountLoginStatus?.enabled&&ecountLoginStatus.guard.gate==='armed'&&ecountLoginStatus.guard.attempts<ecountLoginStatus.guard.allowed_attempts&&<div className="ecount-login-confirm"><label><input type="checkbox" checked={ecountLoginConfirm} onChange={e=>setEcountLoginConfirm(e.target.checked)}/> 이카운트 로그인 API를 실제로 딱 1회 호출하며 실패해도 다시 누르지 않겠습니다.</label><button type="button" disabled={!ecountLoginConfirm||ecountLoginBusy} onClick={runEcountLoginOnce}>로그인 인증 1회 실행</button></div>}
 {ecountLoginMessage&&<p role="status">{ecountLoginMessage}</p>}
 <p className="hint">인증키 및 SESSION_ID는 화면에 표시하지 않습니다. 로그인 성공 후에도 상품정보 조회는 자동 실행되지 않습니다.</p>
 </div>
 </section>}
 </div><BackButton fallback={backToPrevTab}/></div>
{canView&&<AccountView db={db} current={viewUser} open={viewOpen} setOpen={setViewOpen} onPick={u=>{closeAllLayers();if(lookupDirty.current)return;setViewOpen(false);setViewPick(u);setMessage('');setSearch('');setDispatchStart('');setTab('insights');window.scrollTo(0,0);}}/>}
<PhoneNav key={viewUid} userId={viewUid} dept={profile.dept||''} name={profile.display_name||profile.role} tabs={[...phoneTabs,...tabs]} active={activeTab} label={navLabel} badge={{ship:[dispatches.filter(d=>d.status==='requested').length,'확인 전 출고요청'],tasks:[taskTodo,'안 끝낸 업무요청'],dispatch:[dispatches.filter(d=>d.status==='requested').length,'확인 전 출고요청'],dispatch_sales:[salesTodo,'안 넘긴 판매'],purchase:[purchaseCounts.req,'요청됨 구매요청'],purchase_po:[purchaseCounts.late,'납품 지연']}} groups={[...(nav.top.length||phoneTabs.length?[{name:'바로 가기',tabs:[...phoneTabs,...nav.top]}]:[]),...nav.groups,...(moreTabs.length?[{name:'더보기',tabs:moreTabs}]:[])]}
 go={t=>{closeAllLayers();if(lookupDirty.current)return;setSearch('');if(t==='dispatch')setDispatchStart('');setTab(t);setMessage('');}} onSignOut={()=>{if(db)void leave(db);}} onView={canView?()=>setViewOpen(true):undefined} onInstall={appInstalled?undefined:openInstall} onOrder={isAdminRole&&!devPreview?()=>{setNavOrderDraft([...tabs]);setNavOrderOpen(true);}:undefined}/></div></main>
}
// 푸시 알림을 눌러 들어오면 그 일로 간다. 막 열렸을 때는 발주서를 다 불러온 뒤에
function PushOpen({ready,can,go,retry,deny}:{ready:boolean;can:(t:AlarmTarget)=>boolean;go:(t:AlarmTarget)=>void;retry:()=>Promise<void>;deny:()=>void}){const[k,setK]=useState(0);useEffect(()=>onPushOpen(()=>setK(x=>x+1)),[]);const now=useRef({can,go,retry,deny});now.current={can,go,retry,deny};useEffect(()=>{if(!peekPush()||!ready)return;const w=setTimeout(()=>{const t=takePush();if(t?.qr){/* 종이 QR: 방금 등록된 발주서일 수 있어 없으면 한 번 새로 불러온 뒤 다시 본다 */void (async()=>{if(!now.current.can(t)){await now.current.retry();await new Promise(r=>setTimeout(r,300));}if(now.current.can(t))now.current.go(t);else now.current.deny();})();return;}if(t&&t.kind!=='system')now.current.go(now.current.can(t)?t:{...t,kind:'tasks'});},500);return()=>clearTimeout(w);},[k,ready]);return null;}
createRoot(document.getElementById('root')!).render(<><PwaShell/><App/></>);
