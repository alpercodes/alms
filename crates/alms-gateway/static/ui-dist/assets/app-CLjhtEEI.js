import{a as e,c as t,i as n,l as r,n as i,o as a,r as o,s,u as c}from"./index-DkKAvNtR.js";import{n as l,t as u}from"./deps-BXcZQ36L.js";import{A as d,C as f,D as p,E as m,M as h,N as g,O as _,P as v,S as y,T as b,_ as x,a as S,b as C,c as w,d as T,f as ee,g as E,h as D,i as te,j as O,l as ne,m as re,o as k,p as A,r as ie,s as ae,t as oe,u as se,v as ce,w as le,x as ue,y as de}from"./pending-messages-Cj8ZSKr5.js";import{A as fe,B as pe,C as me,D as he,E as ge,F as _e,I as ve,M as ye,N as be,P as xe,R as Se,S as Ce,T as we,_ as Te,a as Ee,c as De,d as j,f as Oe,h as ke,j as Ae,k as je,l as Me,n as Ne,o as Pe,p as Fe,r as Ie,s as Le,t as Re,u as ze,v as Be,w as Ve,x as He}from"./use-session-stream-DxMFipqj.js";import{t as M}from"./entity-state-Dvifu_4n.js";import{a as Ue,n as N,r as P,t as We}from"./agents-5c0l70z3.js";import{activeRunId as F,clearRuns as Ge,replaceRuns as Ke,runListGeneration as qe,selectedRunId as Je}from"./runs-DFsuCj7V.js";import{a as Ye,i as Xe,o as Ze,r as Qe}from"./chat-actions-uXEv39RD.js";import{agentSwitchLoading as $e,bootRetryAvailable as et,runBoot as tt,sessionSwitchLoading as nt,setRunBoot as rt}from"./loading-BG4x1Jgn.js";import{n as it,t as at}from"./select-generation-DvILpFQd.js";import{n as ot,o as st,r as ct,t as lt}from"./runs-aW9eAWOE.js";import{a as ut,i as dt,r as ft,t as pt}from"./load-session-ChqTd5ot.js";var mt=()=>O(`/settings`),ht=e=>h(`/settings`,e),I=a({});async function gt(){try{return I.value=await mt(),!0}catch(e){return console.error(`[settings] refresh failed:`,e),!1}}var L=a(null),R=a(null),z=null,_t=null,vt=0,yt=null,B=null,bt=null;function xt(e,t){let n=t&&t.streamEpoch!=null?String(t.streamEpoch):null;if(wt(),t&&(t.retry||t.manual)||Ee(`agent-events`),!e)return;bt!==null&&(clearTimeout(bt),bt=null);let r=localStorage.getItem(`alms_auth_token`),i=new URLSearchParams;r&&i.set(`token`,r),t&&t.lastEventId!=null&&i.set(`last_event_id`,String(t.lastEventId)),n&&i.set(`stream_epoch`,n);let a=i.toString(),o=`/events/session-activity${a?`?`+a:``}`,s=new EventSource(o);z=s,_t=e,t&&t.retry||(vt=0),yt=t&&t.lastEventId!=null?t.lastEventId:null,B=n;let c=!1,l=!1,u=!1,d=!1,f=null,p=null,m=0,h=!1,g=(e,t,n)=>ne(e,t,n,B),_=async(e,t=B)=>{let n=Number.isSafeInteger(e)?e:null,r=t;if(u){d=!0,p===r?n!=null&&(f=f==null?n:Math.max(f,n)):(p=r,f=n);return}if(s!==z)return;u=!0;let i=se(n,r),a=null;try{a=await pe(null,{includeDms:!0})}catch(e){console.error(`[agent-events] activity reconciliation failed:`,e)}if(s!==z){w(i);return}a?ee(i,a.sessions||[])?m=0:(d=!0,f=n,p=r):w(i),u=!1;let o=d,c=f,l=p;if(d=!1,f=null,p=null,o&&s===z){_(c,l);return}if(!a&&s===z){m++;let e=Math.min(1e3*2**(m-1),3e4);s._reconciliationRetryTimer=setTimeout(()=>{s._reconciliationRetryTimer=null,s===z&&_(null)},e)}};s.addEventListener(`open`,()=>{if(s!==z)return;let e=c||!!(t&&t.reconcileOnOpen);c=!0,l=!0,vt=0,Ee(`agent-events`),e&&_(null)});let v=async(t,n)=>{if(!(h||s!==z)){h=!0,s.close(),console.error(`[agent-events] rejected live event; reconciling:`,n);try{let n=await pe(null,{includeDms:!0});if(s!==z)return;re(n.sessions||[],t,B),z=null,xt(e,{lastEventId:t,streamEpoch:B,reconcileOnOpen:!0})}catch(e){console.error(`[agent-events] contract reconciliation failed:`,e),Le(`agent-events`)}}},y=(e,t)=>s.addEventListener(e,n=>{if(s!==z)return;let r=n.lastEventId,i=r&&/^\d+$/.test(r)?Number(r):null;try{let a=globalThis.__almsContracts;if(!a)throw Error(`Frontend contract bridge is not installed`);t({data:a.parseSseJsonPayload(e,n.data),lastEventId:n.lastEventId}),i!=null&&(yt=r)}catch(t){i==null?(console.error(`[agent-events]`,e,`handler failed:`,t),s.close(),Le(`agent-events`)):v(i,t)}});y(`session_activity_started`,e=>{let t=e.data,n=/^\d+$/.test(e.lastEventId)?Number(e.lastEventId):null;g(`session_activity_started`,t,n)}),y(`session_activity_ended`,e=>{let t=e.data,n=/^\d+$/.test(e.lastEventId)?Number(e.lastEventId):null;g(`session_activity_ended`,t,n)}),y(`stream_state`,e=>{let t=e.data,n=!!(B&&t.stream_epoch&&B!==t.stream_epoch);if(t.stream_epoch&&(B=t.stream_epoch),t.requires_reconciliation||n){let e=Number.isSafeInteger(t.newest)?t.newest:null;_(e)}}),s.onerror=()=>{if(s!==z)return;let t=l;if(l=!1,t&&s.readyState!==EventSource.CLOSED)return;s.close(),vt++,vt>=4&&(vt===4&&console.warn(`[agent-events] still unreachable after`,vt,`attempts for agent`,e,`— retrying in the background`),De(`agent-events`));let n=Math.min(2e3*2**(vt-1),3e4),r=e,i=yt,a=B;bt=setTimeout(()=>{bt=null,_t===r&&xt(r,{lastEventId:i,streamEpoch:a,reconcileOnOpen:!0,retry:!0})},n)}}function St(){if(vt=0,z&&z.readyState===EventSource.OPEN)return;let e=_t;e?xt(e,{lastEventId:yt,streamEpoch:B,reconcileOnOpen:!0,manual:!0}):Ee(`agent-events`)}ze(St);function Ct(){wt(),Ee(`agent-events`)}function wt(){z&&=(z._reconciliationRetryTimer!=null&&(clearTimeout(z._reconciliationRetryTimer),z._reconciliationRetryTimer=null),z.close(),null),_t=null,yt=null,B=null,bt!==null&&(clearTimeout(bt),bt=null)}function Tt(e,t){return!t||typeof t!=`string`?e??null:t===e?null:t}function Et(e){return!e||typeof e!=`string`?null:e}function Dt(e,t){return!t||typeof t!=`string`||!e||typeof e!=`string`?!1:e===t}function Ot(e){let t=new Map;if(!Array.isArray(e))return t;for(let n of e){if(!n||typeof n.agent_id!=`string`||!n.agent_id)continue;let e=t.get(n.agent_id);e?e.push(n):t.set(n.agent_id,[n])}return t}function kt(e,t){if(!e||!t||typeof t!=`string`)return!1;if(e.session_type===`notification`)return ft(e.agent_name,t);if(e.session_type===`dm`){let n=e.participants;return Array.isArray(n)&&n.some(e=>ft(e,t))}return!1}function At(e,t){if(!Array.isArray(e))return[];let n=e.map((e,n)=>({s:e,idx:n,owned:+!kt(e,t)}));return n.sort((e,t)=>e.owned-t.owned||e.idx-t.idx),n.map(e=>e.s)}function jt(e){return Array.isArray(e)?e.filter(e=>e&&e.session_type!==`notification`&&e.session_type!==`job`&&e.session_type!==`subagent`):[]}function Mt(e){return Array.isArray(e)?e.filter(e=>e&&e.session_type===`job`):[]}function Nt(e){return Array.isArray(e)?e.filter(e=>e&&e.session_type===`subagent`):[]}function Pt(e){return!!e&&e.session_type!==`subagent`}var Ft=`alms_active_agent`,V=0;function It(e){return`alms_active_session_${e}`}function Lt(e,t){e&&t&&localStorage.setItem(It(e),t)}function Rt(e,t,n){if(n){let e=t.find(e=>e.id===n);if(e)return e}let r=localStorage.getItem(It(e));if(r){let e=t.find(e=>e.id===r);if(e)return e}return t[0]||null}async function zt(e,t){let n=localStorage.getItem(It(e));if(!n||t.some(e=>e.id===n))return null;try{return await Se(n),n}catch(t){return t&&t.status===404&&localStorage.removeItem(It(e)),null}}async function Bt(){try{let e=await mt();I.value=e,Ue(e.agents||[]);let t=localStorage.getItem(Ft),n=P.value.find(e=>e.is_default),r=P.value[0],i=P.value.find(e=>e.id===t)||n||r;i&&(N.value=i.id,ue.value=Et(i.id),localStorage.setItem(Ft,i.id),await Ht(i.id))}catch(e){throw console.error(`[boot] failed:`,e),e}}async function Vt(){try{return(await pe(null,{includeDms:!0})).sessions||[]}catch(e){return console.error(`[fetchCrossAgentSurfaces] failed:`,e),[]}}async function Ht(e,t){let n=++V,r=!1;try{let[i,a]=await Promise.all([pe(e,{includeDms:!1}),Vt()]);if(n!==V)return;let o=jt(i.sessions||[]);m(o,a),re([...o,...a]),xt(e),r=!0;let s=t?null:await zt(e,o);if(n!==V)return;if(s)x.value=s,Lt(e,s),await pt(s,{isStale:()=>n!==V,logPrefix:`loadAgentSessions:hidden`});else if(o.length>0){let r=Rt(e,o,t);x.value=r.id,Lt(e,r.id),await pt(r.id,{isStale:()=>n!==V,logPrefix:`loadAgentSessions`})}else{let t=await _e(e,`web-chat-`+Date.now());if(n!==V)return;let[r,i]=await Promise.all([pe(e,{includeDms:!1}),Vt()]);if(n!==V)return;m(jt(r.sessions||[]),i),x.value=t.session_id,Ye([],t.session_id),Ke(t.session_id,[]),Ie(t.session_id)}}catch(t){if(n!==V)return;console.error(`[loadAgentSessions] failed:`,t),r||xt(e,{reconcileOnOpen:!0})}}async function Ut(e,t){if(!P.value.find(t=>t.id===e))return;Re(),Ct(),at(),N.value=e,ue.value=Et(e),localStorage.setItem(Ft,e),$e.value=!0,x.value=null,Je.value=null,p(),Ye([]),A.value=[],L.value=null,R.value=null,Ve();let n=Ht(e,t&&t.targetSessionId),r=V;try{await n}finally{r===V&&($e.value=!1)}}var Wt=a(!1);function Gt(){Wt.value=!Wt.value}function Kt(){Wt.value=!1}var qt=a(!1),Jt=a(`keys`);function Yt(e){Jt.value=typeof e==`string`?e:`keys`,qt.value=!0}function Xt(){qt.value=!1}var H=a(`connecting...`),U=(e,t=16)=>u`<svg class="icon" width=${t} height=${t} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${e}</svg>`,Zt=()=>U(u`<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>`),Qt=()=>U(u`<circle cx="6" cy="5.5" r="2.25"/><path d="M2 13c0-2.2 1.8-3.5 4-3.5s4 1.3 4 3.5"/><path d="M10.5 3.6a2.25 2.25 0 010 3.8M12 9.8c1.2.5 2 1.6 2 3.2"/>`),$t=()=>U(u`<path d="M2 4.5a1 1 0 011-1h3l1.5 1.5H13a1 1 0 011 1v6a1 1 0 01-1 1H3a1 1 0 01-1-1z"/>`),en=()=>U(u`<rect x="2.5" y="3.5" width="11" height="10" rx="1"/><path d="M5.5 2v3M10.5 2v3M2.5 7h11"/>`),tn=()=>U(u`<path d="M4 4l8 8M12 4l-8 8"/>`),nn=()=>U(u`<path d="M8 13V3M8 3L4 7M8 3l4 4"/>`),rn=()=>U(u`<rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="currentColor"/>`),an=()=>U(u`<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2"/>`),on=()=>U(u`<path d="M8 3.5v9M3.5 8h9"/>`),sn=()=>U(u`<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>`),cn=()=>U(u`<circle cx="8" cy="8" r="2.75"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/>`),ln=()=>U(u`<path d="M13 9.5A5.5 5.5 0 016.5 3 5.5 5.5 0 1013 9.5z"/>`),un=()=>U(u`<path d="M2.5 4h7M2.5 8h11M2.5 12h5"/><circle cx="12" cy="4" r="1.25"/><circle cx="10" cy="12" r="1.25"/>`),dn=()=>U(u`<path d="M1.5 8.5h3l1.5-4 3 7.5 1.5-3.5h4"/>`),fn=()=>U(u`<path d="M4 2.5h6l2.5 2.5v8.5H4z"/><path d="M6.25 8.5l1.25 1.25 2.25-2.5"/>`),pn=()=>U(u`<path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6"/><circle cx="10" cy="5" r="1.5"/><circle cx="6" cy="11" r="1.5"/>`),mn=()=>U(u`<path d="M13 8H3M3 8l4-4M3 8l4 4"/>`),hn=()=>U(u`<path d="M4 11V7.5a4 4 0 018 0V11l1 1.5H3z"/><path d="M6.75 14h2.5"/>`),gn=()=>U(u`<path d="M2.5 5.5h10M12.5 5.5l-2.5-2.5M13.5 10.5h-10M3.5 10.5l2.5 2.5"/>`),_n=()=>U(u`<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="6" r="1.5"/><path d="M4.5 5v6M4.5 9.5c0-2 7-1 7-2"/>`),vn=()=>U(u`<path d="M14 2L2 7l4.5 2L9 14z"/><path d="M6.5 9L14 2"/>`),yn=()=>U(u`<path d="M13 8a5 5 0 11-1.5-3.6"/><path d="M13 3v2.5h-2.5"/>`);async function W(t,n){if(!t||t===x.value)return;Kt();let r=_.value.find(e=>e.id===t)||de.value.find(e=>e.id===t);if(r&&r.session_type!==`dm`&&r.session_type!==`notification`&&r.session_type!==`job`&&r.agent_id&&N.value&&r.agent_id!==N.value&&P.value.some(e=>e.id===r.agent_id)){await Ut(r.agent_id,{targetSessionId:t});return}let i=at();Re(),e(()=>{x.value=t,Ge(),Je.value=null,Ye([],t),A.value=[],R.value=null,Ve(),he.value=null,nt.value=!0}),Lt(N.value,t);try{await pt(t,{isStale:()=>i!==it,logPrefix:n&&n.logPrefix||`navigateToSession`})}finally{i===it&&(nt.value=!1)}}var bn=`alms.composer.draft.`,xn=`alms.composer.queue.`,Sn=64*1024,Cn=50,wn=256*1024;function Tn(){try{return typeof window<`u`&&!!window.localStorage}catch{return!1}}function En(e){return bn+e}function Dn(e){return xn+e}function On(e){if(!e||!Tn())return``;try{let t=localStorage.getItem(En(e));return typeof t==`string`?t:``}catch{return``}}function kn(e,t){if(!(!e||!Tn())){if(!t){try{localStorage.removeItem(En(e))}catch{}return}try{localStorage.setItem(En(e),t)}catch{try{let n=t.length>Sn?t.slice(0,Sn):t;localStorage.setItem(En(e),n),n.length<t.length&&console.warn(`[composer-storage] draft truncated from %d to %d chars on save (storage quota)`,t.length,n.length)}catch{console.warn(`[composer-storage] draft not persisted (storage rejected both full and truncated writes); in-memory textarea is still authoritative`)}}}}function An(e){if(!(!e||!Tn()))try{localStorage.removeItem(En(e))}catch{}}function jn(e){if(!e||!Tn())return[];try{let t=localStorage.getItem(Dn(e));if(!t)return[];let n=JSON.parse(t);return Array.isArray(n)?n.slice(0,Cn).filter(e=>e&&typeof e.text==`string`).map(e=>({text:e.text})):[]}catch{return[]}}function Mn(e,t){if(!(!e||!Tn()))try{if(!Array.isArray(t)||t.length===0){localStorage.removeItem(Dn(e));return}let n=t.slice(0,Cn).map(e=>({text:e.text})),r=JSON.stringify(n);for(;r.length>wn&&n.length>0;)n=n.slice(0,-1),r=JSON.stringify(n);if(n.length===0){localStorage.removeItem(Dn(e));return}localStorage.setItem(Dn(e),r)}catch{}}function Nn(e){if(!(!e||!Tn()))try{localStorage.removeItem(Dn(e))}catch{}}function Pn(e){An(e),Nn(e)}function Fn(e,t,n){return!n||!Array.isArray(e)||e[0]!==t?e:e.slice(1)}function In({restoredQueue:e,activeRunId:t,activeAgentId:n}){return!Array.isArray(e)||e.length===0?{drain:!1,head:null,remaining:[]}:t||!n?{drain:!1,head:null,remaining:e}:{drain:!0,head:e[0],remaining:e.slice(1)}}var Ln={chat:{Icon:Zt,cls:``,label:`Chat session`},dm:{Icon:gn,cls:`dm`,label:`DM conversation`},notification:{Icon:hn,cls:`notification`,label:`Notification session`},job:{Icon:en,cls:`job`,label:`Job session`},subagent:{Icon:_n,cls:`subagent`,label:`Subagent session`},telegram:{Icon:vn,cls:`telegram`,label:`Telegram session`}};function Rn(e){return Ln[e.session_type]||Ln.chat}function zn(e,t,n,r){if(e===t&&n)return!0;let i=r[e];return!!(i&&!i.finished)}function Bn(e){return W(e,{logPrefix:`selectSession`})}async function Vn(){if(N.value){Re(),at();try{let t=`web-chat-`+Date.now(),n=await _e(N.value,t),[r,i]=await Promise.all([pe(N.value,{includeDms:!0}),Vt()]);e(()=>{m(r.sessions||[],i),x.value=n.session_id,Lt(N.value,n.session_id),Je.value=null,Ye([],n.session_id),A.value=[],Ke(n.session_id,[]),R.value=null,Ve()}),Ie(n.session_id)}catch(e){console.error(`[newSession] failed:`,e)}}}function Hn(e){let t=e.participants;return Array.isArray(t)&&t.length>=2?t.join(` and `):e.context_id||e.id.slice(0,8)}function Un(e){return e.agent_name?`notifications`:e.context_id||e.id.slice(0,8)}function Wn(e){let t=e.context_id||``;return t.startsWith(`job_`)&&t.length>4?`job `+t.slice(4,12):t||e.id.slice(0,8)}function Gn(e){return e.agent_name?`subagent`:e.context_id||e.id.slice(0,8)}function Kn(e){return e.session_type===`dm`?Hn(e):e.session_type===`notification`?Un(e):e.session_type===`job`?Wn(e):e.session_type===`subagent`?Gn(e):e.context_id||e.id.slice(0,8)}function qn(e){if(e.session_type===`notification`&&e.agent_name)return e.agent_name;if(e.session_type===`job`&&e.agent_id){let t=P.value.find(t=>t.id===e.agent_id);return t?t.name:null}if(e.session_type===`subagent`&&e.parent_agent_id){let t=P.value.find(t=>t.id===e.parent_agent_id);return t?t.name:null}return null}function Jn(e,t){return e.session_type===`subagent`?`Invoked by `+t:`Owned by `+t}function Yn({session:t,activeAgentName:n}){let r=i(!1),a=i(null),o=x.value,s=t.id===o,c=zn(t.id,o,F.value,T.value),l=Rn(t),d=l.cls?` session-item-`+l.cls:``,f=e=>{e.stopPropagation(),r.value=!0,a.value=setTimeout(()=>{r.value=!1},3e3)},p=async n=>{n.stopPropagation(),a.value&&=(clearTimeout(a.value),null),r.value=!1;try{await ve(t.id),Pn(t.id),Qe(t.id),Ge(t.id),t.id===x.value&&(Re(),e(()=>{x.value=null,Je.value=null,R.value=null,Ve(),A.value=[]}));let[n,r]=await Promise.all([pe(N.value,{includeDms:!0}),Vt()]);m(n.sessions||[],r)}catch(e){console.error(`[deleteSession] failed:`,e)}},h=e=>{e.stopPropagation(),a.value&&=(clearTimeout(a.value),null),r.value=!1},g=Kn(t),_=t.session_type===`chat`?``:`
Type: `+t.session_type,v=qn(t);return u`
        <div class="session-item${d}${kt(t,n)?` session-item-active-agent`:``} ${s?`active`:``} ${c?`has-run`:``}"
             role="option"
             aria-selected=${s}
             tabindex="0"
             title=${`ID: `+t.id+`
Context: `+t.context_id+_}
             onClick=${()=>Bn(t.id)}
             onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),Bn(t.id))}}>
            <span class="session-type-icon session-type-icon-${l.cls||`default`}" title=${l.label}><${l.Icon} /></span>
            <span class="session-label">${g}</span>
            ${c&&u`<span class="lamp lamp--busy session-run-lamp" role="img" aria-label="Run in progress"></span>`}
            ${v&&u`<span class="session-agent-attribution" title=${Jn(t,v)}>${v}</span>`}
            ${Pt(t)&&(r.value?u`
                    <span class="session-delete-confirm-group" role="group" aria-label="Confirm delete">
                        <button class="session-confirm-btn session-confirm-yes"
                                title="Confirm delete (destructive)"
                                aria-label="Confirm delete"
                                onClick=${p}
                                onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),p(e))}}>Yes</button>
                        <button class="session-confirm-btn session-confirm-no"
                                title="Cancel delete"
                                aria-label="Cancel delete"
                                onClick=${h}
                                onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),h(e))}}>No</button>
                    </span>
                `:u`
                    <button class="session-delete-btn"
                            title="Delete session"
                            aria-label="Delete session"
                            onClick=${f}
                            onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),f(e))}}><${tn} /></button>
                `)}
        </div>
    `}function Xn({label:e,cls:t,id:n}){return u`
        <div class="session-section-divider ${t||``}" role="presentation" id=${n}>
            <span class="session-section-divider-label">${e}</span>
        </div>
    `}function Zn({expanded:e,count:t,headerId:n}){let r=e=>{e.stopPropagation(),b.value=!b.value};return u`
        <div class="session-section-divider session-divider-job session-section-toggle ${e?`expanded`:``}"
             id=${n}
             role="button"
             tabindex="0"
             aria-expanded=${e}
             title=${e?`Collapse jobs`:`Expand jobs`}
             onClick=${r}
             onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),r(e))}}>
            <span class="chev agent-group-chevron" aria-hidden="true"></span>
            <span class="session-section-divider-label">Jobs</span>
            <span class="agent-group-count" title=${t+` job session`+(t===1?``:`s`)}>${t}</span>
        </div>
    `}function Qn(e){let t=Tt(ue.value,e);ue.value=t,t&&t!==N.value&&Ut(t)}function $n({agent:e,expanded:t,sessionCount:n,isActive:r,headerId:i}){let a=t=>{t.stopPropagation(),Qn(e.id)},o=t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),Qn(e.id))},s=r?t?`Collapse sessions`:`Expand sessions`:`Switch to `+e.name;return u`
        <div class="agent-group-header ${t?`expanded`:``} ${r?`active`:``}"
             id=${i}
             role="button"
             tabindex="0"
             aria-expanded=${t}
             title=${s}
             onClick=${a}
             onKeyDown=${o}>
            <span class="chev agent-group-chevron" aria-hidden="true"></span>
            <span class="agent-group-name">${e.name}</span>
            ${n!=null&&u`
                <span class="agent-group-count" title=${n+` session`+(n===1?``:`s`)}>
                    ${n}
                </span>
            `}
        </div>
    `}function er(e){let t=new Set,n=[];for(let r of e){if(r.session_type!==`dm`||!Array.isArray(r.participants)||r.participants.length<2)continue;let e=r.context_id||r.id;t.has(e)||(t.add(e),n.push(r))}return n}function tr(){let e=_.value,t=de.value,n=P.value,r=N.value,i=ue.value,a=We.value?We.value.name:null,o=Ot(e.filter(e=>e.session_type!==`dm`&&e.session_type!==`notification`&&e.session_type!==`job`&&e.session_type!==`subagent`&&e.session_type!==`episodic`)),s=Ot(Nt(t)),c=Ot(t.filter(e=>e.session_type!==`dm`&&e.session_type!==`notification`&&e.session_type!==`job`)),l=At(er(t),a),d=At(t.filter(e=>e.session_type===`notification`),a),f=Mt(t),p=b.value;return u`
        <div class="sidebar-section">
            <div id="session-list" role="listbox" aria-label="Sessions">
                ${(!n||n.length===0)&&l.length===0&&d.length===0&&f.length===0?u`<div class="empty-state">No sessions</div>`:null}
                ${n.map(e=>{let t=Dt(i,e.id),n=e.id===r,l=[...o.get(e.id)||[],...s.get(e.id)||[]],d=n?l.length:(c.get(e.id)||[]).length,f=`agent-group-header-`+e.id;return u`
                        <div class="agent-group" key=${e.id}>
                            <${$n}
                                agent=${e}
                                expanded=${t}
                                sessionCount=${d}
                                isActive=${n}
                                headerId=${f} />
                            <div class="agent-group-body"
                                 role="group"
                                 aria-labelledby=${f}
                                 data-expanded=${t}>
                                <div class="agent-group-sessions">
                                    ${l.length===0?u`<div class="empty-state agent-group-empty">No sessions</div>`:l.map(e=>u`
                                            <${Yn} key=${e.id} session=${e} activeAgentName=${a} />
                                        `)}
                                </div>
                            </div>
                        </div>
                    `})}
                ${l.length>0&&u`
                    <${Xn} label="Direct messages"
                                       cls="session-divider-dm"
                                       id="session-section-dms" />
                    <div role="group" aria-labelledby="session-section-dms">
                        ${l.map(e=>u`
                            <${Yn} key=${e.id} session=${e} activeAgentName=${a} />
                        `)}
                    </div>
                `}
                ${d.length>0&&u`
                    <${Xn} label="Notifications"
                                       cls="session-divider-notification"
                                       id="session-section-notifications" />
                    <div role="group" aria-labelledby="session-section-notifications">
                        ${d.map(e=>u`
                            <${Yn} key=${e.id} session=${e} activeAgentName=${a} />
                        `)}
                    </div>
                `}
                ${f.length>0&&u`
                    <${Zn} expanded=${p}
                                          count=${f.length}
                                          headerId="session-section-jobs" />
                    <div class="agent-group-body"
                         role="group"
                         aria-labelledby="session-section-jobs"
                         data-expanded=${p}>
                        <div class="agent-group-sessions">
                            ${f.map(e=>u`
                                <${Yn} key=${e.id} session=${e} activeAgentName=${a} />
                            `)}
                        </div>
                    </div>
                `}
            </div>
            <button id="new-session-btn" class="btn btn-quiet" type="button" onClick=${Vn}>
                <${on} />
                New session
            </button>
        </div>
    `}var G=a(null),K=a(`agents`);function nr(e){G.value===e?G.value=null:(G.value=e,K.value=e)}var rr=`alms_theme`;function ir(){let e=localStorage.getItem(rr);return e===`dark`||e===`light`?e:typeof window<`u`&&typeof window.matchMedia==`function`&&window.matchMedia(`(prefers-color-scheme: light)`).matches?`light`:`dark`}var q=a(ir());function ar(){let e=q.value===`dark`?`light`:`dark`;q.value=e,localStorage.setItem(rr,e),document.documentElement.setAttribute(`data-theme`,e)}document.documentElement.setAttribute(`data-theme`,q.value);var or=o(()=>I.value.posture||`guarded`),sr={guarded:`Server default posture: runs you start ask for approval before any tool call that is not auto-approved`,autonomous:`Server default posture: tool calls run without asking for approval`,full_control:`Server default posture: tool calls run without asking for approval`};function cr(e,t=!1){return e===`connected`&&t?`hold`:e===`connected`?`ok`:e===`running`?`busy`:e===`error`||e===`offline`?`fail`:`idle`}function lr(e,t=!1,n=!1){return e===`connected`&&t?n?`Live updates stopped`:`Reconnecting…`:e===`connected`?`Connected`:e===`offline`?`Gateway unreachable`:e===`connecting...`?`Connecting`:e}function ur(e){let t=Wt.value;nr(e),Kt(),t&&requestAnimationFrame(()=>{let t=document.getElementById(`panel-tab-`+e)||document.querySelector(`.topbar [aria-controls="sidebar"]`);t&&t.focus({preventScroll:!0})})}function dr(e){if(e.key!==`Escape`)return;e.stopPropagation(),Kt();let t=document.querySelector(`.topbar [aria-controls="sidebar"]`);t&&t.focus({preventScroll:!0})}function fr(){let e=or.value,t=Wt.value,n=G.value;return u`
        ${t&&u`<div class="sidebar-backdrop" onClick=${Kt}></div>`}
        <aside id="sidebar" class=${t?`sidebar-open`:``} aria-label="Sessions and system"
               onKeyDown=${t?dr:void 0}>
            <div class="side-head">
                <h1 class="wordmark">ALMS</h1>
                <span id="posture-badge" class="tag posture-${e}"
                      title=${sr[e]||`Server default posture`}>${e}</span>
                <button class="icon-btn side-theme" type="button"
                        title=${q.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                        aria-label=${q.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                        onClick=${ar}>
                    ${q.value===`dark`?u`<${cn} />`:u`<${ln} />`}
                </button>
                <button class="icon-btn side-close" type="button" aria-label="Close sessions"
                        onClick=${Kt}><${tn} /></button>
            </div>
            <div class="side-status">
                <span class="lamp lamp--${cr(H.value,j.value)}" aria-hidden="true"></span>
                <!-- While the streams are down the stream-dead banner
                     (role="alert") is what announces it. This line shows the
                     same words for sighted readers but drops its
                     role="status" for that time, so a screen reader hears
                     the event once, not twice. SetupBar in app.js does the
                     same. -->
                <span id="status" role=${j.value?void 0:`status`}>${lr(H.value,j.value,Oe.value)}</span>
                ${et.value&&u`
                    <button class="retry-btn" type="button" onClick=${tt}>Retry</button>
                `}
            </div>

            <${tr} />

            <nav class="side-nav" aria-label="System">
                <button class="side-nav-btn ${n===`agents`?`active`:``}" type="button"
                        aria-pressed=${n===`agents`}
                        data-opens-view="agents"
                        onClick=${()=>ur(`agents`)}>
                    <${Qt} /><span>Agents</span>
                </button>
                <button class="side-nav-btn ${n===`jobs`?`active`:``}" type="button"
                        aria-pressed=${n===`jobs`}
                        data-opens-view="jobs"
                        onClick=${()=>ur(`jobs`)}>
                    <${en} /><span>Jobs</span>
                </button>
                <button class="side-nav-btn settings-btn" type="button"
                        onClick=${Yt}>
                    <${an} /><span>Settings</span>
                </button>
            </nav>
        </aside>
    `}function pr(){let e=We.value,t=Wt.value,n=E.value,r=n&&e&&n.agent_id===e.id&&(n.session_type===`chat`||n.session_type===`telegram`);return u`
        <header class="topbar">
            <button class="icon-btn" type="button"
                    aria-label=${t?`Close sessions`:`Open sessions`}
                    aria-expanded=${t}
                    aria-controls="sidebar"
                    onClick=${Gt}>
                ${t?u`<${tn} />`:u`<${sn} />`}
            </button>
            <span class="topbar-title">
                ${e?e.name:`ALMS`}
                ${r&&u`<span class="topbar-session">${Kn(n)}</span>`}
            </span>
            <span class="lamp lamp--${cr(H.value,j.value)}" aria-hidden="true"></span>
            <span class="topbar-status">${lr(H.value,j.value,Oe.value)}</span>
        </header>
    `}function mr(e){return e?new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}):``}function hr(e){if(!e)return``;let t=new Date(e),n=new Date;return t.toDateString()===n.toDateString()?mr(e):t.toLocaleDateString([],{month:`short`,day:`numeric`})}function gr(e){if(!e)return``;let t=new Date(e);if(isNaN(t.getTime()))return``;let n=new Date,r=t.toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`});return t.toDateString()===n.toDateString()?r:`${t.toLocaleDateString([],{month:`short`,day:`numeric`})} ${r}`}function _r(e){e&&(e.scrollTop=e.scrollHeight)}function vr(e){if(!e)return``;let t=``;if(typeof e.querySelector==`function`){let n=e.querySelector(`code`);n&&typeof n.textContent==`string`&&(t=n.textContent)}return!t&&typeof e.textContent==`string`&&(t=e.textContent),t?(t.endsWith(`\r
`)?t=t.slice(0,-2):t.endsWith(`
`)&&(t=t.slice(0,-1)),t):``}function yr(){return!!(typeof navigator<`u`&&navigator.clipboard&&typeof navigator.clipboard.writeText==`function`)}var br=`cb-copy-decorated`,xr=`code-block-wrapper`,Sr=`code-block-copy`,Cr=`code-block-copy--copied`,wr=`alms-code-copy-live`;function Tr(){if(typeof document>`u`)return null;let e=document.getElementById(wr);return e||(e=document.createElement(`div`),e.id=wr,e.setAttribute(`aria-live`,`polite`),e.setAttribute(`role`,`status`),e.style.position=`absolute`,e.style.width=`1px`,e.style.height=`1px`,e.style.padding=`0`,e.style.margin=`-1px`,e.style.overflow=`hidden`,e.style.clip=`rect(0, 0, 0, 0)`,e.style.whiteSpace=`nowrap`,e.style.border=`0`,document.body.appendChild(e),e)}function Er(){let e=Tr();e&&(e.textContent=``,setTimeout(()=>{e.textContent=`Copied to clipboard`},50))}function Dr(){return[`<svg width="14" height="14" viewBox="0 0 20 20" fill="none" `,`stroke="currentColor" stroke-width="1.5" stroke-linecap="round" `,`stroke-linejoin="round" aria-hidden="true">`,`<rect x="7" y="7" width="10" height="10" rx="1.5"/>`,`<path d="M5 13H4a1 1 0 01-1-1V4a1 1 0 011-1h8a1 1 0 011 1v1"/>`,`</svg>`].join(``)}function Or(){return[`<svg width="14" height="14" viewBox="0 0 20 20" fill="none" `,`stroke="currentColor" stroke-width="2" stroke-linecap="round" `,`stroke-linejoin="round" aria-hidden="true">`,`<path d="M4 10l4 4 8-8"/>`,`</svg>`].join(``)}function kr(e){if(typeof document>`u`)return!1;let t=document.createElement(`textarea`);t.value=e,t.style.position=`fixed`,t.style.top=`-9999px`,t.style.left=`-9999px`,t.setAttribute(`readonly`,``),t.setAttribute(`aria-hidden`,`true`),document.body.appendChild(t);let n=!1;try{t.select(),t.setSelectionRange(0,e.length),n=document.execCommand&&document.execCommand(`copy`)}catch{n=!1}return document.body.removeChild(t),!!n}function Ar(e){e&&(e._copyRevertTimer&&=(clearTimeout(e._copyRevertTimer),null),e.classList.add(Cr),e.innerHTML=Or(),e.setAttribute(`aria-label`,`Copied`),e.title=`Copied`,Er(),e._copyRevertTimer=setTimeout(()=>{e.classList.remove(Cr),e.innerHTML=Dr(),e.setAttribute(`aria-label`,`Copy code`),e.title=`Copy code`,e._copyRevertTimer=null},1500))}function jr(e,t,n){e.preventDefault(),e.stopPropagation();let r=vr(t);if(r){if(yr()){navigator.clipboard.writeText(r).then(()=>Ar(n),()=>{kr(r)&&Ar(n)});return}kr(r)&&Ar(n)}}function Mr(e,t=`pre`){if(!e||typeof e.querySelectorAll!=`function`)return;let n=e.querySelectorAll(`.${xr}`);for(let e=0;e<n.length;e++){let t=n[e];if(!t.parentNode)continue;let r=t.querySelector(`pre`);if(!r){t.parentNode.removeChild(t);continue}if(!r.classList.contains(br)){let e=t.parentNode,n=Array.from(t.childNodes);for(let r=0;r<n.length;r++){let i=n[r];i.nodeType===1&&i.classList&&i.classList.contains(Sr)||e.insertBefore(i,t)}e.removeChild(t)}}let r=e.querySelectorAll(t);for(let e=0;e<r.length;e++){let t=r[e];if(t.classList.contains(br))continue;let n=t.parentNode;if(!n)continue;if(n.classList&&n.classList.contains(xr)){if(!n.querySelector(`.${Sr}`)){let e=document.createElement(`button`);e.type=`button`,e.className=Sr,e.setAttribute(`aria-label`,`Copy code`),e.title=`Copy code`,e.innerHTML=Dr(),e.addEventListener(`click`,n=>jr(n,t,e)),n.appendChild(e)}t.classList.add(br);continue}if(!((t.textContent||``).trim().length>0)){t.classList.add(br);continue}let i=document.createElement(`div`);i.className=xr,n.insertBefore(i,t),i.appendChild(t);let a=document.createElement(`button`);a.type=`button`,a.className=Sr,a.setAttribute(`aria-label`,`Copy code`),a.title=`Copy code`,a.innerHTML=Dr(),a.addEventListener(`click`,e=>jr(e,t,a)),i.appendChild(a),t.classList.add(br)}}function Nr({ts:e}){if(!e)return null;let t=gr(e);return t?u`<span class="msg-timestamp" title=${e}>${t}</span>`:null}function Pr({text:e,live:t}){let n=i(!1);if(!e)return null;let r=()=>{n.value=!n.value},a=e.length>0?`${e.length.toLocaleString()} characters`:``,o=t?`Thinking…`:`Reasoning`;return u`
        <div class="reasoning-panel ${t?`reasoning-panel--live`:``} ${n.value?`reasoning-panel--open`:``}">
            <button class="reasoning-panel-toggle" type="button" onClick=${r}
                    aria-expanded=${n.value}>
                <span class="chev reasoning-panel-arrow" aria-hidden="true"></span>
                <span class="reasoning-panel-title">${o}</span>
                <span class="reasoning-panel-hint">${a}</span>
            </button>
            ${n.value&&u`
                <div class="reasoning-panel-body">
                    <pre class="reasoning-panel-text">${e}</pre>
                </div>
            `}
        </div>
    `}function Fr({html:e}){let t=s(null);return r(()=>{Mr(t.current)},[e]),u`
        <div class="msg-body markdown-body" ref=${t}
             dangerouslySetInnerHTML=${{__html:e}} />
    `}function Ir(e,t){let n=D.value;return e?`You`:t||n||``}function Lr({type:e,role:t,text:n,sealed:r,fromAgent:i,reasoning:a,ts:o}){let s=e===`user`?`user`:`agent`,c=Ir(e===`user`,i),d=e===`agent`&&r===!1,f=e===`agent`&&a?u`<${Pr} text=${a} live=${d} />`:null,p=typeof n==`string`&&n.trim().length>0,m=o&&!d;if(e===`agent`&&r){let e=p?l(n):``;return u`
            <div class="msg ${s}">
                <div class="msg-label-row">
                    <div class="msg-label">${c}</div>
                    ${m&&u`<${Nr} ts=${o} />`}
                </div>
                ${f}
                ${p&&u`<${Fr} html=${e} />`}
            </div>
        `}return u`
        <div class="msg ${s}">
            <div class="msg-label-row">
                <div class="msg-label">${c}</div>
                ${m&&u`<${Nr} ts=${o} />`}
            </div>
            ${f}
            ${(p||d)&&u`
                <div class="msg-body ${d?`streaming-cursor`:``}">${n}</div>
            `}
        </div>
    `}function Rr({role:e,fromAgent:t,ts:n,url:r,alt:i}){let a=e===`user`&&!t;return u`
        <div class="msg ${a?`user`:`agent`}">
            <div class="msg-label-row">
                <div class="msg-label">${Ir(a,t)}</div>
                ${n&&u`<${Nr} ts=${n} />`}
            </div>
            <div class="msg-body">
                ${r?u`<img class="msg-image" src=${r} alt=${i||``} />`:`[Image${i?`: `+i:``}]`}
                ${i&&u`<div class="msg-image-caption">${i}</div>`}
            </div>
        </div>
    `}function zr({pending:e,queuedBehind:t,source:n}){let r=`Thinking`,i=`thinking-indicator`;return e?(r=`Sending`,i=`pending-indicator`):t>0?(r=`Queued, position ${t}`,i=`queued-indicator`):n&&n.startsWith(`peer:`)?r=`Replying to message from `+n.slice(5):n===`job`?r=`Running scheduled job`:n===`subagent`&&(r=`Processing subagent result`),u`
        <div class="msg agent msg--status">
            <div class="msg-label-row">
                <div class="msg-label">${D.value||`Agent`}</div>
            </div>
            <div class="msg-body ${i}">${r}</div>
        </div>
    `}function Br({usage:e}){if(!e)return null;let t=e.prompt_tokens||0,n=e.completion_tokens||0;if(t+n===0)return null;let r=e.reasoning_tokens,i=e=>e.toLocaleString(),a=typeof r==`number`&&r>0?`, ${i(r)} reasoning`:``;return u`<div class="msg-tokens">${i(t)} tokens in, ${i(n)} out${a}</div>`}function Vr({text:e,code:t}){return u`
        <div class="msg msg-error ${t?`msg-error--${t.toLowerCase()}`:``}" data-code=${t||``}>
            <div class="msg-error-body">
                <div class="msg-error-title">Error</div>
                <div class="msg-error-text">${e}</div>
            </div>
        </div>
    `}function Hr({id:e,text:t,code:n}){let r=i(!1),a=i(!1);return a.value?null:u`
        <div class="msg msg-warning ${r.value?`msg-warning--collapsed`:``}" data-code=${n||``}>
            <div class="msg-warning-body">
                <div class="msg-warning-header" onClick=${()=>{r.value=!r.value}}>
                    <div class="msg-warning-title">Warning</div>
                    ${n&&u`<span class="msg-warning-code">${n}</span>`}
                    <button class="msg-warning-toggle" type="button"
                            title=${r.value?`Expand`:`Collapse`}
                            aria-label=${r.value?`Expand warning`:`Collapse warning`}
                            aria-expanded=${!r.value}>
                        <span class="chev ${r.value?``:`chev--open`}" aria-hidden="true"></span>
                    </button>
                    <button class="msg-warning-dismiss" type="button" onClick=${t=>{t.stopPropagation(),a.value=!0,e&&Xe(t=>t.id!==e)}}
                            title="Dismiss" aria-label="Dismiss warning">
                        <${tn} />
                    </button>
                </div>
                ${!r.value&&u`
                    <div class="msg-warning-text">${t}</div>
                `}
            </div>
        </div>
    `}function Ur({text:e}){return u`
        <div class="msg-system">
            ${e}
        </div>
    `}function Wr({status:e,error:t}){return!e||e===`completed`?u`<div class="run-boundary run-boundary--completed" />`:u`
        <div class="run-boundary ${e===`failed`?`run-boundary--failed`:e===`cancelled`?`run-boundary--cancelled`:``}">
            <span class="run-boundary-label">${e===`failed`?`run failed`:e===`cancelled`?`run cancelled`:`run ${e}`}</span>
        </div>
        ${e===`failed`&&t&&u`
            <div class="run-boundary-error">${t}</div>
        `}
    `}function Gr({peer:e,reason:t,detail:n}){return u`
        <div class="dm-ended-banner">
            <span class="dm-ended-label">DM conversation with ${e} ended</span>
            <span class="dm-ended-reason">${t}</span>
            ${n&&u`<span class="dm-ended-detail">${n}</span>`}
        </div>
    `}function Kr(e,t){if(!t)return``;switch(e){case`shell`:case`shell_exec`:return t.command?t.command:t.argv?t.argv.join(` `):``;case`fs_read`:return t.path||``;case`fs_write`:return`${t.mode===`append`?`(append) `:``}${t.path||``}`;case`fs_list`:return t.path||`.`;case`workspace_write`:return`${t.file||``}: ${(t.content||``).slice(0,60)}`;case`http_get`:if(!t.url)return``;try{return new URL(t.url).hostname+` `+t.url}catch{return t.url}case`math`:return t.operation?t.operation+`(`+[t.a,t.b,t.n].filter(e=>e!==void 0).join(`, `)+`)`:``;case`echo`:return t.message||t.text||``;case`send_message`:return t.to?`to ${t.to}`:``;case`invoke_agent`:{let e=t.name||t.subagent_name||``,n=t.task||``;return e&&n?`${e}: ${n.length>60?n.slice(0,60)+`…`:n}`:e}case`read_session`:return(t.session_id?t.session_id.slice(0,8)+`…`:``)+(t.last_n?` (last ${t.last_n})`:``);case`read_subagent_session`:return(t.name||``)+(t.last_n?` (last ${t.last_n})`:``);case`list_agents`:case`list_my_sessions`:return``;case`read_messages`:return t.from?`from ${t.from}`:``;case`ignore_message`:return t.from?`from ${t.from}`:``;default:{let e=Object.entries(t);return e.map(([t,n])=>{let r=typeof n==`string`?n:JSON.stringify(n);return e.length>1?`${t}=${r}`:r}).join(` `)}}}function qr(e){return e<1024?e+` B`:e<1024*1024?(e/1024).toFixed(1)+` KB`:(e/(1024*1024)).toFixed(1)+` MB`}var Jr=2e3,Yr=800;function Xr(e){if(!e)return``;let t=e.replace(/\\/g,`/`).split(`/`).filter(Boolean);return t.length<=2?t.join(`/`):`…/`+t.slice(-2).join(`/`)}function J(e){return typeof e==`object`&&!!e&&typeof e.error==`string`}function Zr(e){if(typeof e!=`object`||!e||J(e))return null;let t=typeof e.task_id==`string`?e.task_id:null,n=typeof e.status==`string`?e.status:null,r=typeof e.command==`string`?e.command:null,i=typeof e.exit_code==`number`?e.exit_code:null,a=typeof e.stdout==`string`?e.stdout:``,o=typeof e.stderr==`string`?e.stderr:``,s=typeof e.error==`string`?e.error:null,c=typeof e.message==`string`?e.message:null;return t&&(n===`submitted`||n===`unknown`||n===`not_found_or_still_running`)?u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Status</div>
                <div class="tc-status-row">
                    <span class="tc-kv-badge">${n}</span>
                    <span class="tc-kv-mono">task_id: ${t}</span>
                </div>
                ${c&&u`
                    <pre class="tc-detail-content">${c}</pre>
                `}
            </div>
        `:t&&n===`failed`&&s?u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Status</div>
                <div class="tc-status-row">
                    <span class="tc-kv-badge tc-kv-badge-fail">${n}</span>
                    ${r&&u`<span class="tc-kv-mono">${r}</span>`}
                </div>
            </div>
            <div class="tc-detail-section">
                <div class="tc-detail-label">Error</div>
                <pre class="tc-detail-content tc-detail-error">${s}</pre>
            </div>
        `:i==null&&!a&&!o?null:u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Status</div>
            <div class="tc-status-row">
                <span class="${i===0||i==null?`tc-kv-badge`:`tc-kv-badge tc-kv-badge-fail`}">
                    exit ${i??`?`}
                </span>
                ${t&&u`<span class="tc-kv-mono">task_id: ${t}</span>`}
            </div>
        </div>
        ${a&&u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">stdout</div>
                <pre class="tc-detail-content tc-code-block">${a}</pre>
            </div>
        `}
        ${o&&u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">stderr</div>
                <pre class="tc-detail-content tc-code-block tc-detail-warn">${o}</pre>
            </div>
        `}
    `}function Qr(e,t){if(typeof e!=`object`||!e||J(e)||typeof e.content!=`string`)return null;let n=t&&t.path||``,r=typeof e.lines_returned==`number`?e.lines_returned:null,i=typeof e.total_lines==`number`?e.total_lines:null,a=e.has_more_before===!0,o=e.has_more_after===!0,s=typeof e.note==`string`?e.note:null,c=e.byte_budget_exceeded===!0,l=e.line_truncated===!0,d=[];r!=null&&i!=null?r===i?d.push(`${r} lines (full file)`):d.push(`${r} of ${i} lines`):r!=null&&d.push(`${r} lines`),a&&d.push(`more before`),o&&d.push(`more after`),c&&d.push(`byte-budget exceeded`),l&&d.push(`per-line truncated`);let f=d.join(` · `),p=e.content||``;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label tc-file-header">
                ${n?Xr(n):`File content`}
            </div>
            ${p?u`<pre class="tc-detail-content tc-code-block">${p}</pre>`:u`<pre class="tc-detail-content tc-detail-muted">${s||`(empty)`}</pre>`}
            ${f&&u`<div class="tc-detail-footer">${f}</div>`}
            ${p&&s&&u`<div class="tc-detail-footer">${s}</div>`}
        </div>
    `}function $r(e){if(typeof e!=`object`||!e||J(e))return null;let t=typeof e.path==`string`&&e.path||typeof e.file==`string`&&e.file||null,n=typeof e.replacements==`number`?e.replacements:null,r=typeof e.mode==`string`?e.mode:null,i=e.ok===!0;return t?u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Result</div>
            <div class="tc-status-row">
                <span class="tc-kv-badge ${i?``:`tc-kv-badge-fail`}">
                    ${i?`ok`:`failed`}
                </span>
                <span class="tc-kv-mono">${t}</span>
                ${n!=null&&u`
                    <span class="tc-kv-meta">
                        ${n} ${n===1?`replacement`:`replacements`}
                    </span>
                `}
                ${r&&u`
                    <span class="tc-kv-meta">${r}</span>
                `}
            </div>
        </div>
    `:null}function ei(e){if(typeof e!=`object`||!e||J(e)||!Array.isArray(e.matches))return null;let t=e.matches,n=e.truncated===!0,r=typeof e.truncated_lines==`number`&&e.truncated_lines>0?e.truncated_lines:0;if(t.length===0)return u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Matches</div>
                <div class="tc-detail-footer">No matches found.</div>
            </div>
        `;let i=t[0],a;if(typeof i==`string`)a=u`
            <ul class="tc-match-list">
                ${t.map(e=>u`
                    <li class="tc-match-row tc-match-files">
                        <span class="tc-match-path">${e}</span>
                    </li>
                `)}
            </ul>
        `;else if(i&&typeof i.count==`number`&&typeof i.file==`string`)a=u`
            <ul class="tc-match-list">
                ${t.map(e=>u`
                    <li class="tc-match-row tc-match-count">
                        <span class="tc-match-path">${e.file}</span>
                        <span class="tc-kv-meta">${e.count}</span>
                    </li>
                `)}
            </ul>
        `;else if(i&&typeof i.file==`string`&&typeof i.line==`number`)a=u`
            <ul class="tc-match-list">
                ${t.map(e=>{let t=Array.isArray(e.context_before)?e.context_before:[],n=Array.isArray(e.context_after)?e.context_after:[];return u`
                        <li class="tc-match-row tc-match-content">
                            <div class="tc-match-loc">
                                <span class="tc-match-path">${e.file}</span>
                                <span class="tc-match-sep">:</span>
                                <span class="tc-match-line">${e.line}</span>
                            </div>
                            ${t.length>0&&u`
                                <pre class="tc-match-snippet tc-match-context">${t.join(`
`)}</pre>
                            `}
                            <pre class="tc-match-snippet">${e.content||``}</pre>
                            ${n.length>0&&u`
                                <pre class="tc-match-snippet tc-match-context">${n.join(`
`)}</pre>
                            `}
                        </li>
                    `})}
            </ul>
        `;else return null;let o=typeof e.total_matches==`number`?e.total_matches:null,s=typeof e.total==`number`?e.total:null,c=[];return o==null?s!=null&&c.push(`${s} match${s===1?``:`es`}`):c.push(`${o} match${o===1?``:`es`}`),n&&c.push(`output truncated`),r>0&&c.push(`${r} per-line truncated`),u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Matches</div>
            ${a}
            ${c.length>0&&u`
                <div class="tc-detail-footer">${c.join(` · `)}</div>
            `}
        </div>
    `}function ti(e){if(typeof e!=`object`||!e||J(e)||!Array.isArray(e.files))return null;let t=e.files,n=typeof e.total==`number`?e.total:t.length,r=e.truncated===!0;if(t.length===0)return u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Files</div>
                <div class="tc-detail-footer">No files matched.</div>
            </div>
        `;let i=[];return n===t.length?i.push(`${n} file${n===1?``:`s`}`):i.push(`${t.length} of ${n} files`),r&&i.push(`output truncated`),u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Files</div>
            <ul class="tc-match-list">
                ${t.map(e=>u`
                    <li class="tc-match-row tc-match-files">
                        <span class="tc-match-path">${e}</span>
                    </li>
                `)}
            </ul>
            <div class="tc-detail-footer">${i.join(` · `)}</div>
        </div>
    `}function ni(e){if(typeof e!=`object`||!e||J(e)||!Array.isArray(e.entries))return null;let t=typeof e.path==`string`?e.path:``,n=e.entries;return n.length===0?u`
            <div class="tc-detail-section">
                <div class="tc-detail-label tc-file-header">${t||`/`}</div>
                <div class="tc-detail-footer">Empty directory.</div>
            </div>
        `:u`
        <div class="tc-detail-section">
            <div class="tc-detail-label tc-file-header">${t||`/`}</div>
            <ul class="tc-match-list">
                ${n.map(e=>u`
                    <li class="tc-match-row ${e.is_dir?`tc-match-dir`:`tc-match-file`}">
                        <span class="tc-match-path">
                            ${e.is_dir?`${e.name||``}/`:e.name||``}
                        </span>
                    </li>
                `)}
            </ul>
            <div class="tc-detail-footer">
                ${n.length} ${n.length===1?`entry`:`entries`}
            </div>
        </div>
    `}function ri(e,t,n){let r=n&&n.showFull;if(typeof e!=`object`||!e||J(e))return null;let i=typeof e.status==`number`?e.status:null,a=typeof e.content_type==`string`?e.content_type:null,o=e.body;if(i==null&&o===void 0)return null;let s=a&&a.toLowerCase().includes(`application/json`),c;if(typeof o==`string`)c=o;else if(o==null)c=``;else try{c=JSON.stringify(o,null,2)}catch{c=String(o)}let l=c.length>Jr,d=r&&!r.value&&l?c.slice(0,Jr)+`…`:c,f=e=>{e.stopPropagation(),r&&(r.value=!r.value)},p=i!=null&&i>=200&&i<400?`tc-kv-badge`:`tc-kv-badge tc-kv-badge-fail`,m=[];if(e.headers&&typeof e.headers==`object`&&!Array.isArray(e.headers)){let t=Object.keys(e.headers).sort();for(let n of t){let t=e.headers[n];if(Array.isArray(t))for(let e of t)m.push([n,typeof e==`string`?e:String(e)]);else typeof t==`string`&&m.push([n,t])}}let h=m.length;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Response</div>
            <div class="tc-status-row">
                ${i!=null&&u`
                    <span class="${p}">${i}</span>
                `}
                ${a&&u`
                    <span class="tc-kv-meta">${a}</span>
                `}
            </div>
        </div>
        ${c&&u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">
                    Body${s?` (JSON)`:``}
                </div>
                <pre class="tc-detail-content tc-code-block">${d}</pre>
                ${l&&r&&u`
                    <button class="tc-show-more" onClick=${f}>
                        ${r.value?`Show less`:`Show more`}
                    </button>
                `}
            </div>
        `}
        ${h>0&&u`
            <details class="tc-detail-section tc-http-headers">
                <summary class="tc-detail-label tc-http-headers-summary">
                    Headers (${h})
                </summary>
                <ul class="tc-record-list tc-http-headers-list">
                    ${m.map(([e,t])=>u`
                        <li class="tc-record-row tc-http-header-row">
                            <span class="tc-kv-mono tc-http-header-key">${e}</span>
                            <span class="tc-kv-meta tc-http-header-value">${t}</span>
                        </li>
                    `)}
                </ul>
            </details>
        `}
    `}function ii(e,t,n){let r=n&&n.showFull;if(typeof e!=`object`||!e||J(e))return null;let i=typeof e.task_id==`string`?e.task_id:null,a=typeof e.session_id==`string`?e.session_id:null,o=typeof e.response==`string`?e.response:``,s=t&&(t.name||t.subagent_name)||``;if(i)return u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Subagent (background)</div>
                <div class="tc-status-row">
                    ${s&&u`<span class="tc-kv-badge">${s}</span>`}
                    <span class="tc-kv-mono">task_id: ${i}</span>
                </div>
                ${a&&u`
                    <button class="tc-detail-link"
                        type="button"
                        onClick=${e=>{e.stopPropagation(),W(a,{logPrefix:`invokeAgentLink`})}}>
                        View full session
                    </button>
                `}
            </div>
        `;if(!o&&!a)return null;let c=o.length>Yr,l=r&&!r.value&&c?o.slice(0,Yr)+`…`:o;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Subagent</div>
            <div class="tc-status-row">
                ${s&&u`<span class="tc-kv-badge">${s}</span>`}
                <span class="tc-kv-meta">completed</span>
            </div>
        </div>
        ${o&&u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Response</div>
                <pre class="tc-detail-content">${l}</pre>
                ${c&&r&&u`
                    <button class="tc-show-more" onClick=${e=>{e.stopPropagation(),r&&(r.value=!r.value)}}>
                        ${r.value?`Show less`:`Show more`}
                    </button>
                `}
            </div>
        `}
        ${a&&u`
            <div class="tc-detail-section">
                <button class="tc-detail-link"
                    type="button"
                    onClick=${e=>{e.stopPropagation(),W(a,{logPrefix:`invokeAgentLink`})}}>
                    View full session
                </button>
            </div>
        `}
    `}function ai(e){if(typeof e!=`object`||!e||J(e))return null;let t=e.delivered===!0,n=typeof e.dm_session_id==`string`?e.dm_session_id:null,r=typeof e.note==`string`?e.note:null;return!t&&!n?null:u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Delivery</div>
            <div class="tc-status-row">
                <span class="tc-kv-badge">${t?`delivered`:`pending`}</span>
                ${n&&u`
                    <span class="tc-kv-mono">session: ${n}</span>
                `}
            </div>
            ${r&&u`<div class="tc-detail-footer">${r}</div>`}
        </div>
    `}function oi(e,t,n){let r=n&&n.tool;if(typeof e!=`object`||!e||J(e))return null;let i=Array.isArray(e.messages)?e.messages:null,a=typeof e.summary==`string`&&e.summary.length>0?e.summary:null,o=typeof e.peer==`string`?e.peer:null,s=typeof e.subagent==`string`?e.subagent:null,c=typeof e.session_id==`string`?e.session_id:null,l=typeof e.note==`string`&&e.note.length>0?e.note:null,d=typeof e.message_count==`number`?e.message_count:typeof e.fallback_message_count==`number`?e.fallback_message_count:null,f=typeof e.showing==`number`?e.showing:typeof e.fallback_showing==`number`?e.fallback_showing:i?i.length:null;if(!i&&a){let e=[];return d!=null&&e.push(`${d} messages total`),c&&e.push(`session: ${c.slice(0,8)}…`),u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">
                    ${s?`Subagent ${s}`:`Summary`}
                </div>
                <pre class="tc-detail-content">${a}</pre>
                ${e.length>0&&u`
                    <div class="tc-detail-footer">${e.join(` · `)}</div>
                `}
            </div>
        `}let p=Array.isArray(e.fallback_messages)?e.fallback_messages:null,m=i||p;if(!m)return null;let h=o?`Conversation with ${o}`:s?`Subagent ${s}`:r===`read_session`?`Session messages`:`Messages`,g=[];return f!=null&&d!=null&&f<d?g.push(`showing ${f} of ${d}`):d!=null&&g.push(`${d} messages`),c&&g.push(`session: ${c.slice(0,8)}…`),u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">${h}</div>
            <ul class="tc-chat-list">
                ${m.map(e=>{let t=typeof e.from==`string`&&e.from||typeof e.role==`string`&&e.role||`?`,n=typeof e.content==`string`?e.content:``;return u`
                        <li class="tc-chat-row ${t===`you`||t===`user`?`tc-chat-self`:`tc-chat-peer`}">
                            <span class="tc-chat-sender">${t}</span>
                            <pre class="tc-chat-content">${n}</pre>
                        </li>
                    `})}
            </ul>
            ${l&&u`
                <div class="tc-detail-footer">${l}</div>
            `}
            ${g.length>0&&u`
                <div class="tc-detail-footer">${g.join(` · `)}</div>
            `}
        </div>
        ${a&&u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Summary</div>
                <pre class="tc-detail-content">${a}</pre>
            </div>
        `}
    `}function si(e){if(typeof e!=`object`||!e||J(e)||!Array.isArray(e.agents))return null;let t=e.agents;return t.length===0?u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Agents</div>
                <div class="tc-detail-footer">No other agents available.</div>
            </div>
        `:u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Agents</div>
            <ul class="tc-record-list">
                ${t.map(e=>u`
                    <li class="tc-record-row">
                        <div class="tc-record-head">
                            <span class="tc-kv-badge">${e.name||`?`}</span>
                            ${e.last_active&&u`
                                <span class="tc-kv-meta">${e.last_active}</span>
                            `}
                        </div>
                        ${e.description&&u`
                            <div class="tc-record-body">${e.description}</div>
                        `}
                    </li>
                `)}
            </ul>
            <div class="tc-detail-footer">
                ${t.length} ${t.length===1?`agent`:`agents`}
            </div>
        </div>
    `}function ci(e){if(typeof e!=`object`||!e||J(e)||!Array.isArray(e.sessions))return null;let t=e.sessions,n=typeof e.total==`number`?e.total:t.length,r=typeof e.showing==`number`?e.showing:t.length;if(t.length===0)return u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Sessions</div>
                <div class="tc-detail-footer">No sessions found.</div>
            </div>
        `;let i=[];return r<n?i.push(`showing ${r} of ${n}`):i.push(`${n} sessions`),u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Sessions</div>
            <ul class="tc-record-list">
                ${t.map(e=>{let t=typeof e.session_id==`string`?e.session_id.slice(0,8)+`…`:`?`;return u`
                        <li class="tc-record-row">
                            <div class="tc-record-head">
                                ${e.context_type&&u`
                                    <span class="tc-kv-badge">${e.context_type}</span>
                                `}
                                <span class="tc-kv-mono">${t}</span>
                                ${typeof e.message_count==`number`&&u`
                                    <span class="tc-kv-meta">
                                        ${e.message_count} msg${e.message_count===1?``:`s`}
                                    </span>
                                `}
                                ${e.last_activity&&u`
                                    <span class="tc-kv-meta">${e.last_activity}</span>
                                `}
                            </div>
                            ${e.source_label&&u`
                                <div class="tc-record-body">${e.source_label}</div>
                            `}
                            ${e.summary&&u`
                                <div class="tc-record-body tc-record-summary">
                                    ${e.summary}
                                </div>
                            `}
                        </li>
                    `})}
            </ul>
            <div class="tc-detail-footer">${i.join(` · `)}</div>
        </div>
    `}function li(e){if(J(e))return null;let t;if(typeof e==`string`)t=e;else if(e&&typeof e==`object`)try{t=JSON.stringify(e,null,2)}catch{return null}else if(typeof e==`number`||typeof e==`boolean`)t=String(e);else return null;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Echoed</div>
            <pre class="tc-detail-content">${t}</pre>
        </div>
    `}function ui(e){return J(e)||typeof e!=`number`?null:u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Result</div>
            <div class="tc-status-row">
                <span class="tc-kv-badge">${e}</span>
            </div>
        </div>
    `}function di(e){if(typeof e!=`object`||!e||J(e))return null;let t=typeof e.iso==`string`?e.iso:null,n=typeof e.human==`string`?e.human:null,r=typeof e.timezone==`string`?e.timezone:null,i=typeof e.local_iso==`string`?e.local_iso:null,a=typeof e.local_human==`string`?e.local_human:null,o=typeof e.local_timezone==`string`?e.local_timezone:null,s=typeof e.utc_offset==`string`?e.utc_offset:null;return!t&&!i?null:u`
        ${(t||n)&&u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">UTC</div>
                <div class="tc-status-row">
                    ${r&&u`<span class="tc-kv-badge">${r}</span>`}
                    ${n&&u`<span class="tc-kv-meta">${n}</span>`}
                </div>
                ${t&&u`<pre class="tc-detail-content">${t}</pre>`}
            </div>
        `}
        ${(i||a)&&u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Local</div>
                <div class="tc-status-row">
                    ${o&&u`<span class="tc-kv-badge">${o}</span>`}
                    ${s&&u`<span class="tc-kv-meta">${s}</span>`}
                    ${a&&u`<span class="tc-kv-meta">${a}</span>`}
                </div>
                ${i&&u`<pre class="tc-detail-content">${i}</pre>`}
            </div>
        `}
    `}function fi(e){if(typeof e!=`object`||!e||J(e)||e.ignored!==!0)return null;let t=typeof e.reason==`string`?e.reason:``;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Ignored</div>
            <div class="tc-status-row">
                <span class="tc-kv-badge">ignored</span>
                ${t&&u`<span class="tc-kv-meta">${t}</span>`}
            </div>
        </div>
    `}function pi(e,t,n,r){if(t==null)return null;switch(e){case`shell`:case`shell_exec`:return Zr(t);case`fs_read`:return Qr(t,n);case`fs_write`:case`workspace_write`:case`fs_edit`:return $r(t);case`fs_grep`:return ei(t);case`fs_glob`:return ti(t);case`fs_list`:return ni(t);case`http_get`:return ri(t,n,r);case`invoke_agent`:return ii(t,n,r);case`send_message`:return ai(t);case`read_messages`:case`read_session`:case`read_subagent_session`:return oi(t,n,{...r,tool:e});case`list_agents`:return si(t);case`list_my_sessions`:return ci(t);case`ignore_message`:return fi(t);case`echo`:return li(t);case`math`:return ui(t);case`datetime`:return di(t);default:return null}}var mi=500,hi=200;function gi(e,t){return typeof e==`string`?e.length<=t?e:e.slice(0,t)+`…`:``}var _i={fs_edit:[`old_string`,`new_string`],invoke_agent:[`task`],send_message:[`message`],ignore_message:[`reason`],echo:[`message`,`text`]};function vi(e,t){if(!t||typeof t!=`object`)return!1;let n=_i[e];if(!n)return!1;for(let e of n){let n=t[e];if(typeof n==`string`&&n.length>hi)return!0}return!1}function yi(e){if(e==null)return``;if(e<1e3)return e+`ms`;if(e<6e4)return(e/1e3).toFixed(1)+`s`;let t=Math.floor(e/6e4),n=Math.round(e%6e4/1e3);return t+`m `+n+`s`}function bi(e){if(e==null)return``;if(typeof e==`string`)try{let t=JSON.parse(e);return JSON.stringify(t,null,2)}catch{return e}return JSON.stringify(e,null,2)}function xi(e){if(e==null)return 0;let t=typeof e==`string`?e:JSON.stringify(e);return new Blob([t]).size}function Si(e,t){if(!t)return null;switch(e){case`shell`:case`shell_exec`:if(t.command)return u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Command</div>
                        <pre class="tc-detail-content tc-code-block">${t.command}</pre>
                    </div>
                `;break;case`fs_read`:{let e=typeof t.offset==`number`?t.offset:null,n=typeof t.limit==`number`?t.limit:null,r=e!=null||n!=null?n==null?`from line ${(e||0)+1}`:`lines ${(e||0)+1}–${(e||0)+n}`:null;return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label tc-file-header">${t.path||``}</div>
                    ${r&&u`
                        <div class="tc-status-row">
                            <span class="tc-kv-meta">${r}</span>
                        </div>
                    `}
                </div>
            `}case`fs_write`:return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label tc-file-header">${t.path||``}</div>
                    <div class="tc-status-row">
                        <span class="tc-kv-badge">
                            ${t.mode===`append`?`append`:`overwrite`}
                        </span>
                    </div>
                </div>
                ${t.content&&u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Content</div>
                        <pre class="tc-detail-content tc-code-block">${t.content}</pre>
                    </div>
                `}
            `;case`fs_edit`:{let e=t.replace_all===!0;return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label tc-file-header">${t.path||``}</div>
                    <div class="tc-status-row">
                        <span class="tc-kv-badge">
                            ${e?`replace all`:`replace once`}
                        </span>
                    </div>
                </div>
                ${t.old_string&&u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Find</div>
                        <pre class="tc-detail-content tc-code-block">${gi(t.old_string,hi)}</pre>
                    </div>
                `}
                ${t.new_string&&u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Replace with</div>
                        <pre class="tc-detail-content tc-code-block">${gi(t.new_string,hi)}</pre>
                    </div>
                `}
            `}case`fs_list`:return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label tc-file-header">${t.path||`.`}</div>
                </div>
            `;case`fs_grep`:{let e=typeof t.output_mode==`string`?t.output_mode:`files_with_matches`,n=e!==`files_with_matches`;return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Pattern</div>
                    <div class="tc-status-row">
                        <span class="tc-kv-mono">${t.pattern||``}</span>
                        ${t.path&&u`
                            <span class="tc-kv-meta">in</span>
                            <span class="tc-kv-mono">${t.path}</span>
                        `}
                    </div>
                    ${(n||t.glob||t.case_insensitive)&&u`
                        <div class="tc-status-row">
                            ${n&&u`<span class="tc-kv-badge">${e}</span>`}
                            ${t.glob&&u`<span class="tc-kv-meta">glob: ${t.glob}</span>`}
                            ${t.case_insensitive&&u`<span class="tc-kv-meta">case-insensitive</span>`}
                        </div>
                    `}
                </div>
            `}case`fs_glob`:return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Pattern</div>
                    <div class="tc-status-row">
                        <span class="tc-kv-mono">${t.pattern||``}</span>
                        ${t.path&&u`
                            <span class="tc-kv-meta">in</span>
                            <span class="tc-kv-mono">${t.path}</span>
                        `}
                    </div>
                </div>
            `;case`invoke_agent`:{let e=t.name||t.subagent_name||``,n=t.background===!0;return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Agent</div>
                    <div class="tc-status-row">
                        ${e?u`<span class="tc-kv-badge">${e}</span>`:u`<span class="tc-kv-meta">(ephemeral)</span>`}
                        ${n&&u`<span class="tc-kv-meta">background</span>`}
                    </div>
                </div>
                ${t.task&&u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Task</div>
                        <pre class="tc-detail-content">${gi(t.task,hi)}</pre>
                    </div>
                `}
            `}case`http_get`:if(t.url)return u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Request</div>
                        <div class="tc-status-row">
                            <span class="tc-kv-badge">GET</span>
                            <span class="tc-kv-mono">${t.url}</span>
                        </div>
                    </div>
                `;break;case`workspace_write`:{let e=typeof t.mode==`string`?t.mode:null;return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Workspace</div>
                    <div class="tc-status-row">
                        <span class="tc-kv-badge">${t.file||``}</span>
                        ${e&&u`<span class="tc-kv-meta">${e}</span>`}
                    </div>
                </div>
                ${t.content&&u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Content</div>
                        <pre class="tc-detail-content tc-code-block">${t.content}</pre>
                    </div>
                `}
            `}case`send_message`:return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">To</div>
                    <div class="tc-status-row">
                        <span class="tc-kv-badge">${t.to||``}</span>
                    </div>
                </div>
                ${t.message&&u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Message</div>
                        <pre class="tc-detail-content">${gi(t.message,hi)}</pre>
                    </div>
                `}
            `;case`read_messages`:{let e=typeof t.last_n==`number`?t.last_n:null;return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Filter</div>
                    <div class="tc-status-row">
                        ${t.from&&u`<span class="tc-kv-meta">from</span><span class="tc-kv-badge">${t.from}</span>`}
                        ${e!=null&&u`<span class="tc-kv-meta">last ${e}</span>`}
                    </div>
                </div>
            `}case`read_session`:{let e=typeof t.session_id==`string`&&t.session_id?t.session_id:null,n=typeof t.last_n==`number`?t.last_n:null,r=t.summary_only===!0;return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Session</div>
                    <div class="tc-status-row">
                        ${e&&u`<span class="tc-kv-mono">${e}</span>`}
                        ${r&&u`<span class="tc-kv-badge">summary only</span>`}
                        ${n!=null&&u`<span class="tc-kv-meta">last ${n}</span>`}
                    </div>
                </div>
            `}case`read_subagent_session`:{let e=typeof t.last_n==`number`?t.last_n:null,n=t.summary_only===!0;return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Subagent</div>
                    <div class="tc-status-row">
                        ${t.name&&u`<span class="tc-kv-badge">${t.name}</span>`}
                        ${n&&u`<span class="tc-kv-badge">summary only</span>`}
                        ${e!=null&&u`<span class="tc-kv-meta">last ${e}</span>`}
                    </div>
                </div>
            `}case`ignore_message`:{let e=typeof t.reason==`string`&&t.reason.length>0?t.reason:null;return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Ignore</div>
                    ${e?u`<pre class="tc-detail-content">${gi(e,hi)}</pre>`:u`<div class="tc-detail-footer">no reason given</div>`}
                </div>
            `}case`list_my_sessions`:{let e=typeof t.limit==`number`?t.limit:null,n=t.include_current===!0;return e==null&&!n?null:u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Filter</div>
                    <div class="tc-status-row">
                        ${e!=null&&u`<span class="tc-kv-meta">limit ${e}</span>`}
                        ${n&&u`<span class="tc-kv-badge">include current</span>`}
                    </div>
                </div>
            `}case`list_agents`:case`datetime`:return null;case`echo`:return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Message</div>
                    <pre class="tc-detail-content">${gi(t.message||t.text||``,hi)}</pre>
                </div>
            `;case`math`:{let e=typeof t.operation==`string`?t.operation:``,n=[t.a,t.b,t.n].filter(e=>e!=null);return u`
                <div class="tc-detail-section">
                    <div class="tc-detail-label">Expression</div>
                    <div class="tc-status-row">
                        ${e&&u`<span class="tc-kv-badge">${e}</span>`}
                        ${n.length>0&&u`
                            <span class="tc-kv-mono">(${n.join(`, `)})</span>
                        `}
                    </div>
                </div>
            `}}let n=bi(t);return n?u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Parameters</div>
            <pre class="tc-detail-content">${n}</pre>
        </div>
    `:null}function Ci({params:e}){let t=bi(e);return t?u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Parameters (raw)</div>
            <pre class="tc-detail-content">${t}</pre>
        </div>
    `:null}function wi({tool:e,params:t,panelRef:n}){let a=i(!1);r(()=>{Mr(n?.current,`pre.tc-code-block`)});let o=Si(e,t);return o?vi(e,t)?u`
        ${a.value?u`<${Ci} params=${t} />`:o}
        <div class="tc-detail-rawtoggle">
            <button class="tc-show-more" onClick=${e=>{e.stopPropagation(),a.value=!a.value}}>
                ${a.value?`Hide raw params`:`View raw params`}
            </button>
        </div>
    `:o:null}function Ti({result:e,isFail:t,showFull:n,label:r,blockedTarget:i}){let a=bi(e);if(!a)return null;let o=a.length>mi,s=!n.value&&o?a.slice(0,mi)+`…`:a,c=n.value?` tc-detail-expanded`:``;return u`
        ${i&&u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Target</div>
                <pre class="tc-detail-content tc-code-block tc-detail-error">${i}</pre>
            </div>
        `}
        <div class="tc-detail-section">
            <div class="tc-detail-label">${r}</div>
            <pre class="tc-detail-content${c} ${t?`tc-detail-error`:``}">${s}</pre>
            ${o&&!t&&u`
                <button class="tc-show-more" onClick=${e=>{e.stopPropagation(),n.value=!n.value}}>
                    ${n.value?`Show less`:`Show more`}
                </button>
            `}
        </div>
    `}function Ei({tool:e,params:t,result:n,isFail:a,isCancelled:o,showFull:s,panelRef:c}){let l=i(!1);if(r(()=>{Mr(c?.current,`pre.tc-code-block`)}),n==null&&!a)return null;let d=a&&typeof n==`object`&&n&&typeof n.target==`string`&&n.target.length>0?n.target:null;if(a)return u`<${Ti} result=${n} isFail=${!0}
            showFull=${s} label="Error" blockedTarget=${d} />`;if(o)return u`<${Ti} result=${n} isFail=${!1}
            showFull=${s} label="Result (cancelled)" />`;let f=pi(e,n,t,{showFull:s});return f?u`
        ${l.value?u`<${Ti} result=${n} isFail=${!1}
                showFull=${s} label="Result (raw)" />`:f}
        <div class="tc-detail-rawtoggle">
            <button class="tc-show-more" onClick=${e=>{e.stopPropagation(),l.value=!l.value}}>
                ${l.value?`Hide raw`:`View raw`}
            </button>
        </div>
    `:u`<${Ti} result=${n} isFail=${!1}
            showFull=${s} label="Result" />`}function Di({tool:e,params:t,status:n,result:a,id:o,sourceAgent:c,durationMs:l}){let d=i(!1),f=i(!1),p=e=>{e.stopPropagation(),d.value=!d.value},m=s(null);r(()=>{d.value&&Mr(m.current,`pre.tc-code-block`)});let h=Kr(e,t),g=h.length>80?h.slice(0,80)+`…`:h,_=n===`running`,v=n===`fail`,y=n===`done`,b=n===`cancelled`,x=e===`send_message`,S=v?`tc-fail`:y?`tc-done`:b?`tc-cancelled`:`tc-running`,C=yi(l),w=a==null?0:xi(a),T=w>=100?qr(w):``;return u`
        <div class="tc-row ${S} ${x?`tc-dm`:``} ${d.value?`tc-open`:``}" role="button" tabindex="0"
             aria-expanded=${d.value}
             onClick=${p} onKeyDown=${e=>{e.target===e.currentTarget&&(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),p(e))}}>
            <div class="tc-header">
                <span class="chev tc-chevron" aria-hidden="true"></span>
                <span class="tc-name">${e}</span>
                ${g&&u`<span class="tc-summary">${g}</span>`}
                <span class="tc-spacer"></span>
                ${T&&u`<span class="tc-result-size">${T}</span>`}
                ${C&&u`<span class="tc-duration">${C}</span>`}
                ${_&&u`<span class="tc-status-badge tc-badge-running"><span class="tc-spinner" aria-hidden="true"></span>running</span>`}
                ${v&&u`<span class="tc-status-badge tc-badge-fail">failed</span>`}
                ${b&&u`<span class="tc-status-badge tc-badge-cancelled">cancelled</span>`}
                ${y&&u`<span class="tc-status-badge tc-badge-done">done</span>`}
            </div>
            ${d.value&&u`
                <div class="tc-detail" ref=${m}
                     onClick=${e=>e.stopPropagation()}>
                    ${u`<${wi} tool=${e} params=${t}
                        panelRef=${m} />`}
                    ${u`<${Ei} tool=${e} params=${t}
                        result=${a} isFail=${v} isCancelled=${b}
                        showFull=${f} panelRef=${m} />`}
                </div>
            `}
        </div>
    `}function Oi({children:e,count:t}){return t<=1?e:u`
        <div class="tc-group">
            <div class="tc-group-label">${t} tool calls</div>
            ${e}
        </div>
    `}function ki(e,t){return e?e.length<=t?e:e.slice(0,t)+`...`:``}function Ai(e){switch(e){case`system`:return`cd-role-system`;case`user`:return`cd-role-user`;case`assistant`:return`cd-role-assistant`;case`tool`:return`cd-role-tool`;default:return``}}function ji(e){return e==null?`--`:Number(e).toLocaleString()}function Mi({msg:e,index:t}){let n=i(!1),r=e.role||`unknown`,a=e.content||``,o=e.tool_calls&&e.tool_calls.length>0,s=!!e.tool_call_id,c=ki(a,120),l=`[${t}] ${r}`;if(s&&(l+=` (tool_result)`),o){let t=e.tool_calls.map(e=>e.function?.name||`?`).join(`, `);l+=` -> ${t}`}return u`
        <div class="cd-msg" role="button" tabindex="0" aria-expanded=${n.value}
             onClick=${e=>{e.stopPropagation(),n.value=!n.value}}
             onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),e.stopPropagation(),n.value=!n.value)}}>
            <div class="cd-msg-header">
                <span class="chev cd-msg-chevron ${n.value?`chev--open`:``}" aria-hidden="true"></span>
                <span class="cd-msg-role ${Ai(r)}">${r}</span>
                ${!n.value&&c&&u`<span class="cd-msg-preview">${c}</span>`}
            </div>
            ${n.value&&u`
                <div class="cd-msg-body" onClick=${e=>e.stopPropagation()}>
                    ${a&&u`<pre class="cd-msg-content">${a}</pre>`}
                    ${o&&u`
                        <div class="cd-msg-tools">
                            <div class="cd-section-label">Tool calls:</div>
                            ${e.tool_calls.map(e=>u`
                                <pre class="cd-msg-content">${e.function?.name||`?`}(${e.function?.arguments||``})</pre>
                            `)}
                        </div>
                    `}
                </div>
            `}
        </div>
    `}function Ni({messages:e,toolNames:t,totalTokens:n,systemTokens:r,historyMessageCount:a,agentName:o,agentId:s}){let c=i(!1),l=e=>{e.stopPropagation(),c.value=!c.value},d=Array.isArray(e)?e.length:0,f=o?`Context sent to LLM (${o})`:`Context sent to LLM`;return u`
        <div class="cd-row" role="button" tabindex="0" aria-expanded=${c.value}
             onClick=${l} onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),l(e))}}>
            <div class="cd-header">
                <span class="chev cd-chevron ${c.value?`chev--open`:``}" aria-hidden="true"></span>
                <span class="tag cd-icon">Debug</span>
                <span class="cd-title">${f}</span>
                <span class="cd-stats">
                    ${ji(n)} tokens, ${d} messages, ${(t||[]).length} tools
                </span>
            </div>
            ${c.value&&u`
                <div class="cd-detail" onClick=${e=>e.stopPropagation()}>
                    <!-- Token breakdown -->
                    <div class="cd-section">
                        <div class="cd-section-label">Token breakdown</div>
                        <div class="cd-token-grid">
                            <span class="cd-token-label">System prompt:</span>
                            <span class="cd-token-value">${ji(r)}</span>
                            <span class="cd-token-label">History messages:</span>
                            <span class="cd-token-value">${a}</span>
                            <span class="cd-token-label">Total estimated:</span>
                            <span class="cd-token-value cd-token-total">${ji(n)}</span>
                        </div>
                    </div>

                    <!-- Tools available -->
                    <div class="cd-section">
                        <div class="cd-section-label">Tools available (${(t||[]).length})</div>
                        <div class="cd-tool-list">
                            ${(t||[]).map(e=>u`<span class="cd-tool-tag">${e}</span>`)}
                        </div>
                    </div>

                    <!-- Messages -->
                    <div class="cd-section">
                        <div class="cd-section-label">Messages (${d})</div>
                        <div class="cd-messages">
                            ${(e||[]).map((e,t)=>u`
                                <${Mi} key=${t} msg=${e} index=${t} />
                            `)}
                        </div>
                    </div>
                </div>
            `}
        </div>
    `}async function Pi(e,t){try{await g(`/approvals/${e}`,{decision:t})}catch(e){throw console.error(`[resolveApproval] failed:`,e),e}}function Fi(e){return`approval-`+e}function Ii({approvalId:e,tool:t,params:n}){let r=i(null),a=i(!1),o=async t=>{if(!r.value){r.value=t,a.value=!1;try{await Pi(e,t)}catch{r.value=null,a.value=!0}}},s=r.value!==null,c=Si(t,n),l=JSON.stringify(n,null,2),d=Fi(e)+`-title`;return u`
        <section class="approval-card" id=${Fi(e)} tabindex="-1"
                 aria-labelledby=${d}>
            <h3 id=${d}>
                <span class="approval-card-kicker">Approval needed</span>
                <code class="approval-card-tool">${t}</code>
            </h3>
            <p class="approval-card-note">The run is stopped here until you decide.</p>
            ${c&&u`
                <div class="approval-card-summary">${c}</div>
            `}
            <div class="approval-card-exact">
                <div class="approval-card-exact-label">
                    Exact request, in full.${c?` The summary above may leave parts out.`:``}
                </div>
                <pre class="approval-card-raw">${l}</pre>
            </div>
            <div class="approval-btns">
                <button class="btn btn-approve" type="button" onClick=${()=>o(`approve`)} disabled=${s}>
                    ${r.value===`approve`?`Approving…`:`Approve`}
                </button>
                <button class="btn btn-deny" type="button" onClick=${()=>o(`deny`)} disabled=${s}>
                    ${r.value===`deny`?`Denying…`:`Deny`}
                </button>
                ${a.value&&u`
                    <span class="approval-card-error" role="alert">
                        The decision did not reach the gateway. Check the connection and try again.
                    </span>
                `}
            </div>
        </section>
    `}function Li(e){return typeof e==`string`&&e.endsWith(`...`)}function Ri({runId:e,summary:t,truncated:n}={}){return e?typeof n==`boolean`?n:Li(t):!1}function zi({jobSessionUuid:e}={}){return typeof e==`string`&&e.length>0?e:null}function Bi(e,t){return typeof t==`string`&&t.length>0?t:e||``}var Vi=150;function Hi(e){if(!e)return``;try{return new Date(e).toLocaleTimeString(void 0,{hour:`2-digit`,minute:`2-digit`})}catch{return``}}function Ui(e){switch(e){case`success`:return`Completed`;case`error`:return`Failed`;case`cancelled`:return`Cancelled`;default:return`Finished`}}function Wi({jobName:e,status:t,summary:n,ts:a,runId:o,truncated:s,jobSessionUuid:c,jobSessionId:d}){let f=i(!1),p=i(null),m=i(!1),h=n&&n.length>Vi,g=!h||f.value;r(()=>{if(!f.value||p.value!==null||m.value||!Ri({runId:o,summary:n,truncated:s}))return;m.value=!0;let e=!1;return ct(o).then(t=>{e||(p.value=Bi(n,t&&t.response))}).catch(()=>{e||(p.value=n||``)}).finally(()=>{e||(m.value=!1)}),()=>{e=!0}},[f.value,o,n,s]);let _=p.value==null?n:p.value,v=`job-card--${t||`success`}`,y=Hi(a),b=Ui(t),x=()=>{f.value=!f.value},S=zi({jobSessionUuid:c}),C=e=>{e.stopPropagation(),S&&W(S,{logPrefix:`job-card`})},w=_?l(_):``;return u`
        <div class="job-card ${v}">
            <div class="job-card-header">
                <span class="job-card-label">Scheduled job</span>
                <span class="job-card-name">${e||`unnamed job`}</span>
                <span class="tag job-card-badge">${b}</span>
                ${y&&u`<span class="job-card-time">${y}</span>`}
            </div>
            ${n&&u`
                <div class="job-card-body">
                    ${g?u`<div class="job-card-summary markdown-body"
                                     dangerouslySetInnerHTML=${{__html:w}} />`:u`<div class="job-card-summary-truncated">
                                ${n.slice(0,Vi)}...
                            </div>`}
                </div>
            `}
            ${(h||S)&&u`
                <div class="job-card-actions">
                    ${h&&u`
                        <button class="link-btn job-card-toggle" type="button" onClick=${x}>
                            ${f.value?`Show less`:`Show more`}
                        </button>
                    `}
                    ${S&&u`
                        <button class="btn btn-quiet job-card-goto" type="button" onClick=${C}>
                            Open job session
                        </button>
                    `}
                </div>
            `}
        </div>
    `}var Gi=200;function Ki(e){if(e==null)return``;if(e<1e3)return e+`ms`;if(e<6e4)return(e/1e3).toFixed(1)+`s`;let t=Math.floor(e/6e4),n=Math.round(e%6e4/1e3);return t+`m `+n+`s`}function qi(e){switch(e){case`done`:return`Completed`;case`fail`:return`Failed`;case`cancelled`:return`Cancelled`;default:return`Completed`}}function Ji({name:e,task:t,status:n,toolCount:r,durationMs:a,sessionId:o,summary:s}){let c=i(!1),l=`sa-card--${n||`done`}`,d=qi(n),f=Ki(a),p=s&&s.length>Gi,m=!c.value&&p?s.slice(0,Gi)+`…`:s;return u`
        <div class="sa-card ${l}">
            <div class="sa-card-header">
                <span class="sa-card-label">Subagent</span>
                <span class="sa-card-name">${e||`subagent`}</span>
                <span class="tag sa-card-badge">${d}</span>
                ${f&&u`<span class="sa-card-meta">${f}</span>`}
                ${r>0&&u`<span class="sa-card-meta">${r} tool${r===1?``:`s`}</span>`}
            </div>
            ${t&&u`<div class="sa-card-task">${t}</div>`}
            ${s&&u`
                <div class="sa-card-body">
                    <div class="sa-card-summary">${m}</div>
                    ${p&&u`
                        <button class="link-btn sa-card-toggle" type="button" onClick=${()=>{c.value=!c.value}}>
                            ${c.value?`Show less`:`Show more`}
                        </button>
                    `}
                </div>
            `}
            ${o&&u`
                <div class="sa-card-actions">
                    <button class="btn btn-quiet sa-card-view-btn" type="button" onClick=${e=>{e.stopPropagation(),o&&ge(o)}}>
                        Open subagent session
                    </button>
                </div>
            `}
        </div>
    `}function Yi(e){let t=A.value.filter((t,n)=>n!==e);A.value=t,Mn(x.value,t)}function Xi(){let e=A.value;return e.length===0?null:u`
        <div id="message-queue">
            ${e.map((e,t)=>u`
                <div class="queued-msg">
                    <span class="tag queued-msg-label">Queued</span>
                    <span class="queued-msg-text">${e.text}</span>
                    <button class="icon-btn queued-msg-remove" type="button"
                            title="Remove from queue" aria-label="Remove queued message"
                            onClick=${()=>Yi(t)}><${tn} /></button>
                </div>
            `)}
        </div>
    `}async function Zi(e,t){let n=t?.sessionId||x.value,r=N.value;if(!r)return n?Ze(e=>[...e,{id:ae(),type:`error`,text:`Select an agent before sending a message.`}],n):console.warn(`[startRun] rejected: no agent or session selected`),!1;if(!n)return console.warn(`[startRun] rejected: no session selected`),!1;if(ie(n).length>0)return!1;let i=new Date().toISOString(),a={id:ae(),type:`user`,role:`user`,text:e,ts:i};oe(n,e,a,[{id:ae(),type:`thinking`,pending:!0}]);try{let i=await ot({session_id:n,agent_id:r,input:{type:`text`,text:e}});n&&i?.run_id&&(S(n,a.id,i.run_id),!t?.queued&&!F.value&&A.value.length>0&&await Qi(A.value[0],n))}catch(e){te(n,{messageId:a.id}),Ze(t=>[...t.filter(e=>e.type!==`thinking`),{id:ae(),type:`error`,text:`Failed to start run: ${e.error?.message||e.message||e.status||`unknown error`}`}],n),console.error(`[startRun] failed:`,e)}return!0}async function Qi(e,t){let n=A.value;if(n[0]!==e)return!1;let r=await Zi(e.text,{sessionId:t,queued:!0}),i=A.value,a=Fn(i,e,r);if(a===i){let i=Fn(n,e,r);return i===n?!1:(Mn(t,i),!0)}return A.value=a,Mn(t,a),!F.value&&a.length>0&&await Qi(a[0],t),!0}function $i(e){let t=e.current.value.trim();if(!t||!x.value||!N.value)return;let n=x.value;if(!(!F.value&&ie(n).length>0)){if(e.current.value=``,e.current.style.height=`auto`,An(n),F.value){let r=[...A.value,{text:t}];A.value=r,Mn(n,r),e.current.focus();return}Zi(t)}}async function ea(){if(F.value)try{await lt(F.value)}catch{}}function ta(e){e.style.height=`auto`,e.style.height=Math.min(e.scrollHeight,150)+`px`}function na(){let e=s(null),t=P.value.length>0,n=!!x.value,i=!!N.value,a=t&&i&&n,o=!!F.value,c=P.value.find(e=>e.id===N.value)?.name,l=i?c?`Message ${c}`:`Send a message`:`Select an agent to send a message`,d=x.value;return r(()=>{let t=e.current;t&&(t.value=On(d),ta(t));let n=jn(d),r=In({restoredQueue:n,activeRunId:F.value,activeAgentId:N.value});n.length>0&&(A.value=n),r.drain&&Qi(r.head,d).catch(e=>{console.error(`[queue] mount drain failed:`,e)})},[d]),u`
        <div id="input-area">
            <div class="input-container">
                <textarea id="prompt" ref=${e} rows="1"
                          placeholder=${l}
                          aria-label="Message input"
                          aria-describedby="prompt-hint"
                          disabled=${!a}
                          onKeyDown=${t=>{t.key===`Enter`&&!t.shiftKey&&(t.preventDefault(),$i(e))}}
                          onInput=${()=>{let t=e.current;t&&(ta(t),kn(d,t.value))}}></textarea>
                <div class="composer-actions">
                    <span class="composer-hint" id="prompt-hint">${a?o?`Enter queues this message for after the current run`:`Enter to send, Shift+Enter for a new line`:``}</span>
                    ${o?u`<button id="cancel-run" class="btn btn-stop" type="button"
                                       title="Stop the current run" aria-label="Stop run"
                                       onClick=${ea}><${rn} />Stop run</button>`:u`<button id="send" class="btn btn-primary" type="button" disabled=${!a}
                                       title="Send (Enter)" aria-label="Send message"
                                       onClick=${()=>$i(e)}><${nn} />Send</button>`}
                </div>
            </div>
        </div>
    `}var ra=()=>O(`/agents`),ia=e=>g(`/agents`,e),aa=(e,t)=>v(`/agents/${e}`,t),oa=e=>d(`/agents/${e}`),sa=e=>g(`/agents/${e}/default`),ca={"claude-opus-4-7":{name:`Claude Opus 4.7`,provider:`anthropic`},"claude-opus-4-6":{name:`Claude Opus 4.6`,provider:`anthropic`},"claude-sonnet-4-6":{name:`Claude Sonnet 4.6`,provider:`anthropic`},"claude-sonnet-4-5":{name:`Claude Sonnet 4.5`,provider:`anthropic`},"claude-haiku-4-5":{name:`Claude Haiku 4.5`,provider:`anthropic`},"gpt-5.4":{name:`GPT-5.4`,provider:`openai`},"gpt-5.4-mini":{name:`GPT-5.4 mini`,provider:`openai`},"gpt-5.4-nano":{name:`GPT-5.4 nano`,provider:`openai`},"gpt-4.1":{name:`GPT-4.1`,provider:`openai`},"gpt-4.1-mini":{name:`GPT-4.1 mini`,provider:`openai`},"gpt-4.1-nano":{name:`GPT-4.1 nano`,provider:`openai`},"gpt-4o":{name:`GPT-4o`,provider:`openai`},"gpt-4o-mini":{name:`GPT-4o mini`,provider:`openai`},"o4-mini":{name:`o4-mini`,provider:`openai`},o3:{name:`o3`,provider:`openai`},"o3-mini":{name:`o3-mini`,provider:`openai`},"grok-4.20":{name:`Grok 4.20`,provider:`xai`},"grok-4-fast":{name:`Grok 4 Fast`,provider:`xai`},"grok-3":{name:`Grok 3`,provider:`xai`},"grok-3-mini":{name:`Grok 3 mini`,provider:`xai`},"deepseek-chat":{name:`DeepSeek Chat (V3)`,provider:`deepseek`},"deepseek-reasoner":{name:`DeepSeek Reasoner (R1)`,provider:`deepseek`},"mistral-large-latest":{name:`Mistral Large`,provider:`mistral`},"mistral-medium-latest":{name:`Mistral Medium`,provider:`mistral`},"mistral-small-latest":{name:`Mistral Small`,provider:`mistral`},"codestral-latest":{name:`Codestral`,provider:`mistral`},"ministral-8b-latest":{name:`Ministral 8B`,provider:`mistral`},"open-mistral-nemo":{name:`Mistral Nemo`,provider:`mistral`},"llama-3.3-70b-versatile":{name:`Llama 3.3 70B`,provider:`groq`},"llama-3.1-8b-instant":{name:`Llama 3.1 8B (Instant)`,provider:`groq`},"deepseek-r1-distill-llama-70b":{name:`DeepSeek R1 Distill (70B)`,provider:`groq`},"qwen-2.5-32b":{name:`Qwen 2.5 32B`,provider:`groq`},"qwen2.5-coder:32b":{name:`Qwen 2.5 Coder 32B`,provider:`ollama`},"deepseek-r1:7b":{name:`DeepSeek R1 7B`,provider:`ollama`},"llama3.3:70b":{name:`Llama 3.3 70B`,provider:`ollama`},"deepseek/deepseek-r1":{name:`DeepSeek R1`,provider:`openrouter`},"deepseek/deepseek-chat-v3-0324":{name:`DeepSeek Chat v3`,provider:`openrouter`},"anthropic/claude-haiku-5.5":{name:`Claude Haiku 5.5`,provider:`openrouter`},"z-ai/glm-5.2":{name:`GLM 5.2`,provider:`openrouter`},"z-ai/glm-5.1":{name:`GLM 5.1`,provider:`openrouter`},"minimax/minimax-m2.7":{name:`MiniMax M2.7`,provider:`openrouter`},"xiaomi/mimo-v2-pro":{name:`MiMo v2-pro`,provider:`openrouter`},"moonshotai/kimi-k2.6":{name:`Kimi K2.6`,provider:`openrouter`},"google/gemma-4-31b-it":{name:`Gemma 4 31B`,provider:`openrouter`}},la=`claude-opus-4-7,claude-sonnet-4-6,claude-haiku-4-5,claude-opus-4-6,gpt-5.4,gpt-5.4-mini,gpt-5.4-nano,gpt-4.1,gpt-4.1-mini,gpt-4o,gpt-4o-mini,o4-mini,o3,grok-4.20,grok-4-fast,grok-3-mini,deepseek-chat,deepseek-reasoner,mistral-large-latest,mistral-small-latest,codestral-latest,llama-3.3-70b-versatile,llama-3.1-8b-instant,deepseek-r1-distill-llama-70b,qwen2.5-coder:32b,deepseek-r1:7b,llama3.3:70b,anthropic/claude-haiku-5.5,z-ai/glm-5.2,deepseek/deepseek-r1,deepseek/deepseek-chat-v3-0324,z-ai/glm-5.1,minimax/minimax-m2.7,xiaomi/mimo-v2-pro,moonshotai/kimi-k2.6,google/gemma-4-31b-it`.split(`,`);function ua(e){if(!e)return``;let t=ca[e];return t?t.name:e}function da(e){if(!e)return`unknown`;let t=ca[e];return t?t.provider:e.includes(`/`)?`openrouter`:e.includes(`:`)?`ollama`:e.startsWith(`claude`)?`anthropic`:e.startsWith(`gpt`)||/^o\d/.test(e)?`openai`:e.startsWith(`grok`)?`xai`:e.startsWith(`deepseek-`)?`deepseek`:e.startsWith(`mistral-`)||e.startsWith(`codestral-`)||e.startsWith(`ministral-`)||e.startsWith(`open-mistral-`)||e.startsWith(`open-mixtral-`)?`mistral`:e.startsWith(`llama-`)?`groq`:e.startsWith(`gemini-`)?`google`:`unknown`}var fa={anthropic:`Anthropic`,openai:`OpenAI`,openrouter:`OpenRouter`,xai:`xAI`,deepseek:`DeepSeek`,mistral:`Mistral`,groq:`Groq`,ollama:`Ollama`,google:`Google`,unknown:`Custom`};function pa(e){if(!e)return``;if(e===`gemini`)return`Gemini`;let t=fa[e];return t&&e!==`unknown`?t:e}function ma({modelId:e,provider:t}){let n=t||da(e),r=fa[n]||fa.unknown;return u`
        <span class="model-provider-badge model-provider-badge--${n}"
              title=${`Provider: ${r}`}>${r}</span>
    `}function ha({modelId:e,showBadge:t=!0,muted:n=!1}){if(!e)return null;let r=ua(e);return u`
        <span class="model-display ${n?`model-display--muted`:``}"
              title=${r===e?e:`${r} (${e})`}>
            <span class="model-name">${r}</span>
            ${t&&u`<${ma} modelId=${e} />`}
        </span>
    `}function ga({value:e,defaultValue:t,showBadge:n=!0}){let r=e&&e.trim?e.trim():e,i=!!r&&r!==t,a=r||t;if(!a)return u`<span class="model-display model-display--muted">unknown</span>`;let o=ua(a),s=o===a?a:`${o} (${a})`;return i?u`
            <span class="model-display" title=${s}>
                <span class="model-override-pill" title="Per-run override">override</span>
                <span class="model-name">${o}</span>
                ${n&&u`<${ma} modelId=${a} />`}
            </span>
        `:u`
        <span class="model-display model-display--default" title=${s}>
            <span class="model-default-label">Default</span>
            <span class="model-name">${o}</span>
            ${n&&u`<${ma} modelId=${a} />`}
        </span>
    `}function _a({value:e,defaultValue:t}){let n=e&&e.trim?e.trim():e,r=!!n&&n!==t,i=n||t;return i?r?u`
            <span class="model-display">
                <span class="model-override-pill" title="Per-run override">override</span>
                <${ma} provider=${i} />
            </span>
        `:u`
        <span class="model-display model-display--default">
            <span class="model-default-label">Default</span>
            <${ma} provider=${i} />
        </span>
    `:u`<span class="model-display model-display--muted">unknown</span>`}function va(e){return e===`Enter`||e===` `}function ya(e){return!e||typeof e.key!=`string`||e.defaultPrevented?!1:va(e.key)}function ba(e){return!(!e||e.defaultPrevented)}function xa(e,t){let n=!!e,r=!!t;return n===r?{}:{debug_mode:r}}function Sa(e){return e==null?`inherit`:e===0?`disable`:`custom`}var Ca=e=>e&&e>0?String(e):``;function wa(e){return{description:e.description||``,model:e.model||``,provider:e.provider||``,posture:e.posture||``,thinkingMode:Sa(e.thinking_budget_tokens),thinkingDraft:Ca(e.thinking_budget_tokens),effort:e.reasoning_effort||``,geminiMode:Sa(e.gemini_thinking_budget),geminiDraft:Ca(e.gemini_thinking_budget),summaryProvider:e.summary_provider||``,summaryModel:e.summary_model||``,debugMode:!!e.debug_mode,telegramAction:`keep`,telegramToken:``}}var Ta={description:`description`,model:`model`,provider:`provider`,posture:`posture`,thinking_budget_tokens:`thinking`,clear_thinking_budget_tokens:`thinking`,reasoning_effort:`effort`,clear_reasoning_effort:`effort`,gemini_thinking_budget:`gemini`,clear_gemini_thinking_budget:`gemini`,summary_provider:`summaryProvider`,clear_summary_provider:`summaryProvider`,summary_model:`summaryModel`,clear_summary_model:`summaryModel`,debug_mode:`debugMode`,telegram_token:`telegram`},Ea={description:`general`,model:`general`,provider:`general`,posture:`general`,thinking:`reasoning`,effort:`reasoning`,gemini:`reasoning`,summaryProvider:`summaries`,summaryModel:`summaries`,telegram:`telegram`,debugMode:`debug`};function Da(e,t,n,r,i){if(n===`inherit`)i!=null&&(e[`clear_${t}`]=!0);else if(n===`disable`)i!==0&&(e[t]=0);else if(n===`custom`){let n=parseInt(r,10);!isNaN(n)&&n>=0&&n!==i&&(e[t]=n)}}function Oa(e,t,n,r){let i=(n||``).trim();i!==(r||``)&&(i===``?e[`clear_${t}`]=!0:e[t]=i)}function ka(e,t){let n={};e.description!==(t.description||``)&&(n.description=e.description),(e.model||``)!==(t.model||``)&&(n.model=e.model||``),(e.posture||``)!==(t.posture||``)&&(n.posture=e.posture||``),(e.provider||``)!==(t.provider||``)&&(n.provider=e.provider||``),e.telegramAction===`set`&&e.telegramToken.trim()?n.telegram_token=e.telegramToken.trim():e.telegramAction===`remove`&&(n.telegram_token=``),Da(n,`thinking_budget_tokens`,e.thinkingMode,e.thinkingDraft,t.thinking_budget_tokens);let r=t.reasoning_effort||null;e.effort===``?r!=null&&(n.clear_reasoning_effort=!0):e.effort!==r&&(n.reasoning_effort=e.effort),Da(n,`gemini_thinking_budget`,e.geminiMode,e.geminiDraft,t.gemini_thinking_budget),Oa(n,`summary_provider`,e.summaryProvider,t.summary_provider),Oa(n,`summary_model`,e.summaryModel,t.summary_model),Object.assign(n,xa(t.debug_mode,e.debugMode));let i=[],a=[];for(let e of Object.keys(n)){let t=Ta[e];i.includes(t)||i.push(t),a.includes(Ea[t])||a.push(Ea[t])}return{body:n,changed:i,sections:a}}function Aa(e){let t={},n=(e.summaryModel||``).trim()!==``,r=(e.summaryProvider||``)!==``;return n&&!r&&(t.summaryProvider=`Choose a provider for the summary model.`),r&&!n&&(t.summaryModel=`Name a model for the summary provider.`),e.thinkingMode===`custom`&&e.thinkingDraft===``&&(t.thinking=`Enter a token count.`),e.geminiMode===`custom`&&e.geminiDraft===``&&(t.gemini=`Enter a token count.`),e.telegramAction===`set`&&e.telegramToken.trim()===``&&(t.telegram=`Paste the bot token.`),t}var ja=`Emits a snapshot of the context window sent to the LLM on every turn, rendered below the chat. Applies from the next run.`;function Ma(e){return`Each ${e} applies only when the agent is on that provider; the others are ignored.`}var Na=`Optional cheaper model for compaction summaries and episodic memory. Set provider and model together, or neither.`,Pa=[`a[href]`,`button:not([disabled])`,`input:not([disabled])`,`select:not([disabled])`,`textarea:not([disabled])`,`summary`,`[tabindex]:not([tabindex="-1"])`].join(`,`),Fa=[];function Ia(e){if(e){Fa.push(document.activeElement),e.focus({preventScroll:!0});return}let t=Fa.pop();t&&typeof t.focus==`function`&&document.contains(t)&&t.focus({preventScroll:!0})}function La(e){return Array.from(e.querySelectorAll(Pa)).filter(e=>e.getAttribute(`tabindex`)!==`-1`&&e.getClientRects().length>0)}function Ra(e,t){if(e.key!==`Tab`||!t)return!1;let n=La(t);if(n.length===0)return e.preventDefault(),!0;let r=n[0],i=n[n.length-1],a=document.activeElement;return e.shiftKey&&(a===r||a===t||!t.contains(a))?(e.preventDefault(),i.focus(),!0):!e.shiftKey&&(a===i||!t.contains(a))?(e.preventDefault(),r.focus(),!0):!1}function za(e){return t=>{if(t.key===`Escape`){t.stopPropagation(),e();return}Ra(t,t.currentTarget.querySelector(`[role="dialog"]`))}}var Ba=`(max-width: 720px)`;function Va({name:e,title:n,lead:i,sections:a,active:o,onSelect:s,unsaved:c=[],onClose:l,footer:d,children:f}){let p=a.find(e=>e.id===o)||a[0],m=t=>`${e}-tab-${t}`,[h,g]=t(()=>window.matchMedia(Ba).matches);return r(()=>{let e=window.matchMedia(Ba),t=()=>g(e.matches);return e.addEventListener(`change`,t),()=>e.removeEventListener(`change`,t)},[]),r(()=>{let t=document.getElementById(`${e}-pane`);t&&(t.scrollTop=0)},[p.id]),r(()=>{let t=t=>{let n=document.getElementById(`${e}-dialog`);!n||n.contains(t.target)||(t.key===`Escape`?l():t.key===`Tab`&&(t.preventDefault(),n.focus()))};return document.addEventListener(`keydown`,t),()=>document.removeEventListener(`keydown`,t)},[e,l]),u`
        <div class="settings-overlay open" onClick=${e=>{e.target===e.currentTarget&&c.length===0&&l()}} onKeyDown=${za(l)}>
            <div class="settings-modal" role="dialog" aria-modal="true" id=${`${e}-dialog`}
                 aria-labelledby=${`${e}-title`} tabindex="-1" ref=${Ia}>
                <header class="sd-head">
                    <div class="sd-head-text">
                        <h2 id=${`${e}-title`}>${n}</h2>
                        ${i&&u`<p class="sd-lead">${i}</p>`}
                    </div>
                    <button class="icon-btn sd-close" type="button"
                            aria-label=${`Close ${n}`} title="Close"
                            onClick=${l}><${tn} /></button>
                </header>

                <div class="sd-nav" role="tablist" aria-label=${`${n} sections`}
                     aria-orientation=${h?`horizontal`:`vertical`} onKeyDown=${e=>{let t=a.findIndex(t=>m(t.id)===e.target.id),n=t>=0?t:a.findIndex(e=>e.id===p.id),r=-1;if(e.key===`ArrowDown`||e.key===`ArrowRight`?r=(n+1)%a.length:e.key===`ArrowUp`||e.key===`ArrowLeft`?r=(n-1+a.length)%a.length:e.key===`Home`?r=0:e.key===`End`&&(r=a.length-1),r<0)return;e.preventDefault(),s(a[r].id);let i=document.getElementById(m(a[r].id));i&&i.focus()}}>
                    ${a.map(t=>{let n=t.id===p.id,r=c.includes(t.id);return u`
                            <button class="sd-tab ${n?`active`:``} ${t.group?`sd-tab--group`:``}"
                                    type="button" key=${t.id}
                                    role="tab"
                                    id=${m(t.id)}
                                    aria-selected=${n}
                                    aria-label=${r?`${t.label}, unsaved changes`:void 0}
                                    aria-controls=${`${e}-pane`}
                                    tabindex=${n?0:-1}
                                    onClick=${()=>s(t.id)}>
                                <span class="sd-tab-label">${t.label}</span>
                                ${r&&u`<span class="sd-tab-mark" aria-hidden="true"></span>`}
                            </button>
                        `})}
                </div>

                <div class="sd-pane" id=${`${e}-pane`} role="tabpanel"
                     aria-labelledby=${m(p.id)}>
                    <h3 class="sd-pane-title">${p.title||p.label}</h3>
                    ${p.lead&&u`<p class="sd-pane-lead">${p.lead}</p>`}
                    ${f}
                </div>

                <footer class="sd-foot">${d}</footer>
            </div>
        </div>
    `}function Ha({count:e,saving:t,saved:n,error:r,onSave:i,onClose:a}){let o=`No unsaved changes`,s=``;return t?o=`Saving…`:e>0?(o=e===1?`1 unsaved change`:`${e} unsaved changes`,s=`sd-status--unsaved`):n&&(o=n,s=`sd-status--saved`),u`
        ${r&&u`
            <div class="sd-error" role="alert">
                <strong>${r.title}</strong>
                ${r.items.length>1?u`<ul>${r.items.map(e=>u`<li key=${e}>${e}</li>`)}</ul>`:u` ${r.items[0]||``}`}
            </div>
        `}
        <div class="sd-foot-row">
            <p class="sd-status ${s}" role="status">
                ${s&&u`<span class="lamp ${s===`sd-status--saved`?`lamp--ok`:`lamp--hold`}" aria-hidden="true"></span>`}
                <span>${o}</span>
            </p>
            <button class="settings-cancel" type="button" onClick=${a}>
                ${e>0?`Cancel`:`Close`}
            </button>
            <button class="settings-save" type="button"
                    onClick=${()=>{t||i()}}
                    disabled=${e===0}>
                Save changes
            </button>
        </div>
    `}function Ua(e){requestAnimationFrame(()=>{let t=document.querySelector(`#${e}-dialog .settings-cancel`);t&&t.focus()})}function Wa({title:e,note:t,children:n}){let r=`sf-group-${e.toLowerCase().replace(/[^a-z0-9]+/g,`-`)}`;return u`
        <section class="sf-group" aria-labelledby=${r}>
            <h4 class="sf-group-title" id=${r}>${e}</h4>
            ${t&&u`<p class="sf-group-note">${t}</p>`}
            ${n}
        </section>
    `}function Y({id:e,label:t,hint:n,warn:r,changed:i,group:a,below:o,children:s}){let c=[n&&`${e}-hint`,r&&`${e}-warn`,i&&`${e}-state`].filter(Boolean).join(` `),l=a?{"aria-labelledby":`${e}-label`}:{id:e};return c&&(l[`aria-describedby`]=c),r&&(l[`aria-invalid`]=`true`),u`
        <div class="sf ${i?`sf--changed`:``} ${r?`sf--warn`:``}">
            ${a?u`<span class="sf-label" id=${`${e}-label`}>${t}</span>`:u`<label class="sf-label" for=${e}>${t}</label>`}
            <div class="sf-body">
                <div class="sf-control">${s(l)}</div>
                ${o}
                ${n&&u`<p class="sf-hint" id=${`${e}-hint`}>${n}</p>`}
                ${r&&u`<p class="sf-warn" id=${`${e}-warn`}>${r}</p>`}
                ${i&&u`<span class="sr-only" id=${`${e}-state`}>Not saved yet.</span>`}
            </div>
        </div>
    `}function X({attrs:e,value:t,onInput:n,unit:r,size:i=`md`,note:a,...o}){return u`
        <input ...${e} ...${o} class="settings-input sf-num sf-num--${i}" type="number"
               inputmode="numeric"
               value=${t}
               onInput=${e=>n(e.target.value)} />
        ${r&&u`<span class="sf-unit">${r}</span>`}
        ${a&&u`<span class="sf-unit sf-unit--note">${a}</span>`}
    `}function Ga({attrs:e,checked:t,onChange:n,disabled:r}){return u`
        <input ...${e} class="sf-switch" type="checkbox" role="switch"
               checked=${t}
               disabled=${r}
               onChange=${e=>n(e.target.checked)} />
        <span class="sf-switch-text" aria-hidden="true">${t?`On`:`Off`}</span>
    `}function Ka({attrs:e,name:t,value:n,options:r,onChange:i,inline:a}){return u`
        <div ...${e} class="sf-choice ${a?`sf-choice--inline`:``}" role="radiogroup">
            ${r.map(e=>u`
                <label class="sf-option ${e.value===n?`selected`:``}" key=${e.value}>
                    <input type="radio" name=${t} value=${e.value}
                           checked=${e.value===n}
                           onChange=${()=>i(e.value)} />
                    <span class="sf-option-text">
                        <span class="sf-option-label">${e.label}</span>
                        ${e.desc&&u`<span class="sf-option-desc">${e.desc}</span>`}
                    </span>
                </label>
            `)}
        </div>
    `}function qa({rows:e}){return u`
        <dl class="sf-facts">
            ${e.map(([e,t])=>u`
                <div class="sf-fact" key=${e}>
                    <dt>${e}</dt>
                    <dd>${t}</dd>
                </div>
            `)}
        </dl>
    `}function Ja(e){let t=Number(e);if(e===``||!Number.isFinite(t)||t<60)return``;for(let[e,n]of[[86400,`d`],[3600,`h`],[60,`min`]])if(t>=e){let r=t/e;return`= ${Number.isInteger(r)?r:r.toFixed(1)} ${n}`}return``}var Ya=[{id:`general`,label:`General`,lead:`What this agent runs on and how far it may act without asking. Anything left on the server default follows Settings.`},{id:`reasoning`,label:`Reasoning`,lead:Ma(`row`)},{id:`summaries`,label:`Summaries`,lead:`${Na} Leave both on the server default to follow Settings.`},{id:`telegram`,label:`Telegram`,title:`Telegram bot`,lead:`A bot token gives this agent its own Telegram bot. A change takes effect after the server restarts.`},{id:`debug`,label:`Debug`}],Xa=[`minimal`,`low`,`medium`,`high`],Za=[`openai`,`anthropic`,`openrouter`],Qa=[`openai`,`anthropic`,`openrouter`,`gemini`],$a=e=>Number(e).toLocaleString();function eo(e){return e==null?`unset`:e===0?`off`:`${$a(e)} tokens`}function to({id:e,label:t,mode:n,draft:r,serverValue:i,changed:a,warn:o,onMode:s,onDraft:c}){let l=[{value:`inherit`,label:`Server default (${eo(i)})`},{value:`disable`,label:`Off`},{value:`custom`,label:`Custom`}];return u`
        <${Y} id=${e} label=${t} group changed=${a} warn=${o}
                  below=${n===`custom`&&u`
                      <div class="sf-control sf-control--follow">
                          <${X} attrs=${{id:`${e}-value`,"aria-label":`${t}, tokens`}}
                              unit="tokens" min="0" step="1024"
                              value=${r} onInput=${c} />
                      </div>
                  `}>
            ${t=>u`
                <${Ka} attrs=${t} name=${e} inline value=${n} options=${l}
                           onChange=${s} />
            `}
        <//>
    `}async function no(){try{let e=await ra();return Ue(e.agents||e||[]),!0}catch(e){return console.error(`[agents] fetch failed:`,e),!1}}function ro({agent:e,onClose:t}){let n=i(null),r=n.value||P.value.find(t=>t.id===e.id)||e,a=i(`general`),o=i(wa(r)),s=i(!1),c=i(``),l=i(null),d=I.value,f=d.model||``,p=d.provider||``,m=d.posture||`guarded`,h=d.llm||{},g=d.context?.summary_provider||``,_=d.context?.summary_model||``,v=d.llm_providers||[],y=o.value,b=e=>t=>{o.value={...o.value,[e]:t},c.value=``},x=ka(y,r),S=Aa(y),C=e=>x.changed.includes(e),w=async()=>{s.value=!0,c.value=``,l.value=null;try{let e=await aa(r.id,x.body),t=await no(),i=t&&P.value.find(e=>e.id===r.id)||e;n.value=t?null:i,o.value=wa(i);let a=x.changed.includes(`telegram`)?`Saved. The Telegram change needs a server restart.`:`Saved. Applies from the next run.`;c.value=t?a:`${a} The agent list could not be refreshed, so other views may show the old values until it is.`,Ua(`agent-edit`)}catch(e){l.value={title:`Not saved.`,items:[e.error?.message||e.message||`The server did not accept the request.`]}}finally{s.value=!1}},T=!!r.has_telegram,ee=y.provider&&!Za.includes(y.provider)?[...Za,y.provider]:Za,E=v.length>0?v:Qa,D=y.summaryProvider&&!E.includes(y.summaryProvider)?[...E,y.summaryProvider]:E,te=[{value:``,label:`Server default (${m})`},{value:`guarded`,label:`Guarded`,desc:`Asks you before a risky tool call.`},{value:`full_control`,label:`Full control`,desc:`Runs every tool without asking.`},{value:`autonomous`,label:`Autonomous`,desc:`Runs every tool without asking, and expects nobody to be watching: for background agents, scheduled jobs and subagents.`}],O=[{value:`keep`,label:T?`Keep it`:`None`},{value:`set`,label:T?`Replace it`:`Set a token`},...T?[{value:`remove`,label:`Remove it`}]:[]],ne={general:()=>u`
            <${Y} id="agent-description" label="Description" changed=${C(`description`)}
                      hint="A line about what this agent is for. Optional.">
                ${e=>u`
                    <input ...${e} class="settings-input" type="text"
                           value=${y.description}
                           onInput=${e=>b(`description`)(e.target.value)} />
                `}
            <//>
            <${Y} id="agent-model" label="Model" changed=${C(`model`)}
                      hint="Leave empty to use the server default."
                      below=${u`
                          <p class="sf-readback">
                              Runs on <${ga} value=${y.model.trim()} defaultValue=${f} />
                              ${y.model.trim()&&u`
                                  <button class="link-btn" type="button"
                                          onClick=${()=>{b(`model`)(``);let e=document.getElementById(`agent-model`);e&&e.focus()}}>Use the server default</button>
                              `}
                          </p>
                      `}>
                ${e=>u`
                    <input ...${e} class="settings-input sf-mono" type="text"
                           list="agent-model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder=${f||`server default`}
                           value=${y.model}
                           onInput=${e=>b(`model`)(e.target.value)} />
                    <datalist id="agent-model-suggestions">
                        ${la.map(e=>u`<option value=${e} key=${e} />`)}
                    </datalist>
                `}
            <//>
            <${Y} id="agent-provider" label="Provider" changed=${C(`provider`)}
                      below=${u`
                          <p class="sf-readback">
                              Runs on <${_a} value=${y.provider} defaultValue=${p||`openai`} />
                          </p>
                      `}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${y.provider}
                            onChange=${e=>b(`provider`)(e.target.value)}>
                        <option value="">Server default (${pa(p||`openai`)})</option>
                        ${ee.map(e=>u`<option value=${e} key=${e}>${pa(e)}</option>`)}
                    </select>
                `}
            <//>
            <${Y} id="agent-posture" label="Posture" group changed=${C(`posture`)}>
                ${e=>u`
                    <${Ka} attrs=${e} name="agent-posture" value=${y.posture}
                               options=${te} onChange=${b(`posture`)} />
                `}
            <//>
        `,reasoning:()=>u`
            <${to} id="agent-thinking" label="Anthropic thinking budget"
                mode=${y.thinkingMode} draft=${y.thinkingDraft}
                serverValue=${h.anthropic?.thinking_budget_tokens}
                changed=${C(`thinking`)} warn=${S.thinking}
                onMode=${e=>{o.value={...o.value,thinkingMode:e,thinkingDraft:e===`custom`?o.value.thinkingDraft:``},c.value=``}}
                onDraft=${b(`thinkingDraft`)} />
            <${Y} id="agent-effort" label="OpenAI reasoning effort" changed=${C(`effort`)}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${y.effort}
                            onChange=${e=>b(`effort`)(e.target.value)}>
                        <option value="">Server default (${h.openai?.reasoning_effort||`no override`})</option>
                        ${Xa.map(e=>u`<option value=${e} key=${e}>${e[0].toUpperCase()+e.slice(1)}</option>`)}
                    </select>
                `}
            <//>
            <${to} id="agent-gemini" label="Gemini thinking budget"
                mode=${y.geminiMode} draft=${y.geminiDraft}
                serverValue=${h.gemini?.thinking_budget}
                changed=${C(`gemini`)} warn=${S.gemini}
                onMode=${e=>{o.value={...o.value,geminiMode:e,geminiDraft:e===`custom`?o.value.geminiDraft:``},c.value=``}}
                onDraft=${b(`geminiDraft`)} />
        `,summaries:()=>u`
            <${Y} id="agent-summary-provider" label="Provider"
                      changed=${C(`summaryProvider`)} warn=${S.summaryProvider}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${y.summaryProvider}
                            onChange=${e=>b(`summaryProvider`)(e.target.value)}>
                        <option value="">Server default (${g?pa(g):`same as the agent`})</option>
                        ${D.map(e=>u`<option value=${e} key=${e}>${pa(e)}</option>`)}
                    </select>
                `}
            <//>
            <${Y} id="agent-summary-model" label="Model"
                      changed=${C(`summaryModel`)} warn=${S.summaryModel}>
                ${e=>u`
                    <input ...${e} class="settings-input sf-mono" type="text"
                           list="agent-summary-model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder=${_||`server default`}
                           value=${y.summaryModel}
                           onInput=${e=>b(`summaryModel`)(e.target.value)} />
                    <datalist id="agent-summary-model-suggestions">
                        ${la.map(e=>u`<option value=${e} key=${e} />`)}
                    </datalist>
                `}
            <//>
        `,telegram:()=>u`
            <div class="sf">
                <span class="sf-label">Stored token</span>
                <div class="sf-body">
                    <p class="key-state">
                        <span class="lamp ${T?`lamp--ok`:`lamp--off`}" aria-hidden="true"></span>
                        <span>${T?`A token is stored. It is never shown.`:`None.`}</span>
                    </p>
                </div>
            </div>
            <${Y} id="agent-telegram" label="Change" group
                      changed=${C(`telegram`)} warn=${S.telegram}
                      below=${y.telegramAction===`set`&&u`
                          <div class="sf-control sf-control--follow">
                              <input class="settings-input sf-mono" type="password"
                                     id="agent-telegram-token"
                                     aria-label="Telegram bot token"
                                     autocomplete="off" spellcheck="false"
                                     placeholder="Paste the bot token"
                                     value=${y.telegramToken}
                                     onInput=${e=>b(`telegramToken`)(e.target.value)} />
                          </div>
                      `}>
                ${e=>u`
                    <${Ka} attrs=${e} name="agent-telegram" inline value=${y.telegramAction}
                               options=${O}
                               onChange=${e=>{o.value={...o.value,telegramAction:e,telegramToken:e===`set`?o.value.telegramToken:``},c.value=``}} />
                `}
            <//>
        `,debug:()=>u`
            <${Y} id="agent-debug" label="Context-window inspection"
                      changed=${C(`debugMode`)} hint=${ja}>
                ${e=>u`<${Ga} attrs=${e} checked=${y.debugMode} onChange=${b(`debugMode`)} />`}
            <//>
        `};return u`
        <${Va}
            name="agent-edit"
            title=${`${r.name} settings`}
            sections=${Ya}
            active=${a.value}
            onSelect=${e=>{a.value=e}}
            unsaved=${x.sections}
            onClose=${t}
            footer=${u`
                <${Ha} count=${x.changed.length} saving=${s.value} saved=${c.value}
                            error=${l.value} onSave=${w} onClose=${t} />
            `}>
            ${(ne[a.value]||ne.general)()}
        <//>
    `}async function io(){try{let e=await ra();Ue(e.agents||e||[])}catch(e){console.error(`[agents] fetch failed:`,e)}}function ao({agent:e,isActive:t,onEdit:n}){let r=i(``),a=i(!1),o=i(null),s=I.value.model||``,c=I.value.provider||``;return u`
        <div class="agent-card ${t?`active`:``}"
             role="option"
             tabindex="0"
             aria-label=${`Select agent `+e.name}
             aria-selected=${t?`true`:`false`}
             onClick=${t=>{ba(t)&&Ut(e.id)}}
             onKeyDown=${t=>{t.target===t.currentTarget&&ya(t)&&(t.preventDefault(),Ut(e.id))}}>
            <div class="agent-card-header">
                <span class="agent-card-name">${e.name}</span>
                ${e.is_default&&u`<span class="agent-badge">default</span>`}
            </div>
            <div class="agent-card-meta agent-card-meta--model">
                <span class="agent-card-meta-label">Model</span>
                <${ga} value=${e.model} defaultValue=${s} />
            </div>
            ${e.provider&&u`
                <div class="agent-card-meta agent-card-meta--provider">
                    <span class="agent-card-meta-label">Provider</span>
                    <${_a} value=${e.provider} defaultValue=${c} />
                </div>
            `}
            ${e.posture&&u`
                <div class="agent-card-meta agent-card-meta--posture">
                    <span class="agent-card-meta-label">Posture</span>
                    <span>${e.posture}</span>
                </div>
            `}
            ${r.value&&u`<div class="agent-error">${r.value}</div>`}
            <div class="agent-card-actions">
                <button class="agent-card-btn" onClick=${t=>{t&&t.stopPropagation(),n(e)}}>Edit</button>
                ${!e.is_default&&u`
                    <button class="agent-card-btn" onClick=${async t=>{t&&t.stopPropagation();try{await sa(e.id),await io()}catch(e){r.value=e.error?.message||e.message||`Failed`}}}>Make default</button>
                `}
                ${a.value?u`
                        <button class="agent-card-btn agent-card-btn--danger agent-card-btn--confirm" onClick=${async t=>{t&&t.stopPropagation(),o.value&&=(clearTimeout(o.value),null),a.value=!1;try{if(await oa(e.id),await io(),e.id===N.value){let e=P.value.find(e=>e.is_default)||P.value[0]||null;e?Ut(e.id):(N.value=null,ue.value=null)}}catch(e){r.value=e.error?.message||e.message||`Delete failed`}}}>Confirm delete</button>
                        <button class="agent-card-btn" onClick=${e=>{e&&e.stopPropagation(),o.value&&=(clearTimeout(o.value),null),a.value=!1}}>Cancel</button>
                    `:u`<button class="agent-card-btn agent-card-btn--danger" onClick=${e=>{e&&e.stopPropagation(),a.value=!0,o.value=setTimeout(()=>{a.value=!1},3e3)}}>Delete</button>`}
            </div>
        </div>
    `}function oo(){let e=i(``),t=i(``),n=i(!1),a=i(null);r(()=>{K.value===`agents`&&io()},[K.value]);let o=dt(e.value),s=(e.value||``).trim(),c=s!==``&&o!==s,l=async()=>{let r=dt(e.value);if(!r){(e.value||``).trim()===``?t.value=`Agent name is required`:t.value=`Agent name must contain at least one letter or digit`;return}let i=ut(r);if(i){t.value=i.message;return}t.value=``,n.value=!0;try{let t=await ia({name:r});t.id||console.warn(`[agents] POST /agents returned no id for agent:`,r,t),e.value=``,await io()}catch(e){t.value=e.error?.message||e.message||`Failed to create agent`}finally{n.value=!1}};return u`
        <div class="agent-list-container">
            <div class="agent-create-row">
                <input type="text" placeholder="New agent name..."
                       aria-label="Agent name"
                       value=${e.value}
                       onInput=${t=>{e.value=t.target.value}}
                       onKeyDown=${e=>{e.key===`Enter`&&l()}} />
                <button class="agent-card-btn agent-create-btn" onClick=${l}
                        disabled=${n.value}>
                    ${n.value?`Creating…`:`Create agent`}
                </button>
            </div>
            ${c&&u`
                <div class="agent-create-preview">
                    Will be saved as: <code>${o}</code>
                </div>
            `}

            ${t.value&&u`<div class="agent-error">${t.value}</div>`}

            <div class="agent-list" role="listbox" aria-label="Agents">
                ${P.value.length===0?u`<div class="empty-state">No agents</div>`:P.value.map(e=>u`
                        <${ao} key=${e.id} agent=${e}
                                      isActive=${e.id===N.value}
                                      onEdit=${e=>{a.value=e}} />
                    `)}
            </div>

            ${a.value&&u`
                <${ro}
                    agent=${a.value}
                    onClose=${()=>{a.value=null}} />
            `}
        </div>
    `}var so=e=>O(`/agents/${e}/workspace`),co=(e,t,n)=>v(`/agents/${e}/workspace/${t}`,{content:n}),lo=e=>g(`/agents/${e}/workspace/open`,{}),uo=[`personality`,`goals`,`memories`,`user`];async function fo(){if(!N.value){L.value=null;return}try{let e=await so(N.value);L.value=e.files||e}catch(e){e.status===404||e.error?.code===`NOT_FOUND`?L.value=`unavailable`:L.value=`error`}}function po({agentId:e,doOpen:t}){let n=i(!1),r=i(null),a=async()=>{if(!(n.value||!e)){n.value=!0,r.value=null;try{await t(e),r.value={kind:`ok`,text:`Opened`},setTimeout(()=>{r.value?.kind===`ok`&&(r.value=null)},2e3)}catch(e){let t=e?.error?.code,n=e?.error?.message||e?.message||`Failed to open workspace`,i=n;t===`NOT_CONFIGURED`?i=`Workspace dir not configured`:t===`WORKSPACE_PATH_MISSING`?i=`Workspace path is missing on disk`:t===`LAUNCHER_FAILED`&&(i=`Failed to launch file explorer`),r.value={kind:`err`,text:i,full:n}}finally{n.value=!1}}};return u`
        <div class="ws-open-row">
            <button class="ws-open-btn"
                    type="button"
                    onClick=${a}
                    onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),a())}}
                    disabled=${n.value||!e}
                    title="Open this agent's workspace directory in the host file explorer"
                    aria-label="Open workspace in file explorer">
                ${n.value?`Opening...`:`Open in Explorer`}
            </button>
            ${r.value&&u`
                <span class="ws-flash ${r.value.kind===`ok`?`ok`:`err`}"
                      title=${r.value.full||``}
                      role=${r.value.kind===`err`?`alert`:`status`}>
                    ${r.value.text}
                </span>
            `}
        </div>
    `}function mo({agentId:e,filename:t,content:n}){let a=i(n||``),o=i(``),s=i(!1);return r(()=>{a.value=n||``},[n]),u`
        <div class="ws-file">
            <div class="ws-file-label">${t}</div>
            <textarea class="ws-textarea"
                      rows="6"
                      value=${a.value}
                      onInput=${e=>{a.value=e.target.value}}></textarea>
            <div class="ws-file-actions">
                <button class="ws-save" onClick=${async()=>{if(!s.value){s.value=!0,o.value=``;try{await co(e,t,a.value),o.value=`Saved`,setTimeout(()=>{o.value=``},2e3),await fo()}catch(e){o.value=`Error: `+(e.error?.message||e.message||`save failed`)}finally{s.value=!1}}}} disabled=${s.value}>
                    ${s.value?`Saving...`:`Save`}
                </button>
                ${o.value&&u`
                    <span class="ws-flash ${o.value.startsWith(`Error`)?`err`:`ok`}">
                        ${o.value}
                    </span>
                `}
            </div>
        </div>
    `}function ho(){return r(()=>{K.value===`workspace`&&fo()},[K.value,N.value]),N.value?L.value===null?u`<div class="loading-state">Loading...</div>`:L.value===`unavailable`?u`<div class="ws-notice">Workspace not configured for this agent</div>`:L.value===`error`?u`<div class="ws-notice ws-notice--error">The workspace could not be loaded. Close this view and open it again to retry.</div>`:u`
        <div>
            <${po}
                agentId=${N.value}
                doOpen=${lo} />
            ${uo.map(e=>u`
                <${mo}
                    key=${e}
                    agentId=${N.value}
                    filename=${e}
                    content=${L.value[e+`.md`]||L.value[e]||``} />
            `)}
        </div>
    `:u`<div class="ws-notice">No agent selected</div>`}var go=M.jobs;function _o(){return M.getJobMutationGeneration()}function vo(e,t){M.replaceJobs(e,t)}function yo(e){M.createOptimisticJob(e)}function bo(e,t){M.confirmOptimisticJobCreate(e,t)}function xo(e){M.rollbackOptimisticJobCreate(e)}function So(e){M.cancelOptimisticJob(e)}function Co(e,t){M.confirmOptimisticJobCancel(e,t)}function wo(e){M.rollbackOptimisticJobCancel(e)}var To=()=>O(`/jobs`),Eo=e=>g(`/jobs`,e),Do=e=>d(`/jobs/${e}`),Oo=0,ko=[{label:`1m`,cron:`* * * * *`,desc:`Every minute`},{label:`5m`,cron:`*/5 * * * *`,desc:`Every 5 minutes`},{label:`15m`,cron:`*/15 * * * *`,desc:`Every 15 minutes`},{label:`30m`,cron:`*/30 * * * *`,desc:`Every 30 minutes`},{label:`1h`,cron:`0 * * * *`,desc:`Every hour`},{label:`6h`,cron:`0 */6 * * *`,desc:`Every 6 hours`},{label:`12h`,cron:`0 */12 * * *`,desc:`Every 12 hours`},{label:`1d`,cron:`0 0 * * *`,desc:`Daily at midnight`}];function Ao(e){return e===`pending`||e===`active`}function jo(e){let t=e.status||`active`;return e.terminal_reason?`${t} (${e.terminal_reason.replaceAll(`_`,` `)})`:t}function Mo(e){return e.retry_count?`${e.retry_count} dispatch ${e.retry_count===1?`retry`:`retries`}`:``}function No(e){if(!e)return``;let t=ko.find(t=>t.cron===e.trim());return t?t.desc:e.trim().split(/\s+/).length===5?e:`Invalid cron (need 5 fields)`}function Po(e){let t=e=>String(e).padStart(2,`0`);return`${e.getFullYear()}-${t(e.getMonth()+1)}-${t(e.getDate())}T${t(e.getHours())}:${t(e.getMinutes())}`}function Fo(){let e=new Date(Date.now()+5*6e4);return e.setSeconds(0,0),Po(e)}function Io(){let e=new Date;return e.setSeconds(0,0),Po(e)}async function Lo(){let e=_o();try{let t=await To();vo(t.jobs||t||[],e)}catch(e){console.error(`[jobs] fetch failed:`,e)}}function Ro(){let e=i(`recurring`),t=i(``),n=i(Fo()),a=i(``),o=i(N.value||``),s=i(``),c=i(``),l=i(!1),d=i(!1);r(()=>{K.value===`jobs`&&Lo()},[K.value]),r(()=>{o.value=N.value||``},[N.value]);let f=No(t.value),p=e.value===`once`?!!n.value:!!t.value.trim(),m=!!o.value&&p&&!!a.value.trim(),h=async()=>{if(!m)return;s.value=``,c.value=``,l.value=!0;let r=null;try{let i;if(e.value===`once`){let e=new Date(n.value);if(isNaN(e.getTime())){s.value=`Invalid date/time. Please select a valid date.`,l.value=!1;return}i={type:`once`,run_at:e.toISOString()}}else i={type:`recurring`,cron:t.value.trim()};let u={agent_id:o.value,schedule:i,prompt:a.value.trim()};r=`optimistic-job-`+ ++Oo,yo({id:r,...u,status:`pending`,next_run_at:null,last_run_at:null});let f=await Eo(u);bo(r,f),r=null,t.value=``,a.value=``,d.value=!1,n.value=Fo(),c.value=e.value===`once`?`Job scheduled (one-time).`:`Recurring job created.`,setTimeout(()=>{c.value=``},4e3)}catch(e){r&&xo(r);let t=e.error?.message||e.message||``;s.value=t||`Failed to create job. Check that all fields are filled and the schedule is valid.`}finally{l.value=!1}},g=async e=>{s.value=``,So(e);try{Co(e,await Do(e))}catch(t){wo(e),t.status===409&&await Lo(),s.value=t.error?.message||t.message||`Failed to cancel job`}};return u`
        <div>
            <div class="jobs-form">
                <select class="jobs-select" aria-label="Agent that runs the job" value=${o.value}
                        onChange=${e=>{o.value=e.target.value}}>
                    ${P.value.map(e=>u`
                        <option value=${e.id}>${e.name}</option>
                    `)}
                </select>

                <div class="schedule-mode-toggle">
                    <button class="cron-btn ${e.value===`recurring`?`active`:``}"
                            onClick=${()=>{e.value=`recurring`}}>
                        Recurring
                    </button>
                    <button class="cron-btn ${e.value===`once`?`active`:``}"
                            onClick=${()=>{e.value=`once`}}>
                        Run once
                    </button>
                </div>

                ${e.value===`recurring`?u`
                    <div class="cron-presets">
                        ${ko.map(e=>u`
                            <button class="cron-btn ${t.value===e.cron?`active`:``}"
                                    title=${e.desc}
                                    onClick=${()=>{t.value=e.cron,d.value=!1}}>
                                ${e.label}
                            </button>
                        `)}
                        <button class="cron-btn ${d.value?`active`:``}"
                                title="Custom cron expression"
                                onClick=${()=>{d.value=!0,t.value=``}}>
                            custom
                        </button>
                    </div>

                    ${d.value&&u`
                        <input class="jobs-input" type="text" placeholder="min hour dom mon dow"
                               aria-label="Cron expression"
                               value=${t.value}
                               onInput=${e=>{t.value=e.target.value}} />
                    `}

                    ${t.value&&u`
                        <div class="cron-preview">${f}</div>
                    `}
                `:u`
                    <input class="jobs-input" type="datetime-local" aria-label="Run at"
                           value=${n.value}
                           min=${Io()}
                           onInput=${e=>{n.value=e.target.value}} />
                `}

                <textarea class="jobs-textarea" rows="2" placeholder="What should the agent do?"
                          aria-label="Prompt for the agent"
                          value=${a.value}
                          onInput=${e=>{a.value=e.target.value}}></textarea>

                ${!o.value&&u`
                    <div class="empty-state">
                        No agents available. Create an agent first.
                    </div>
                `}

                <button class="jobs-submit" onClick=${h}
                        disabled=${l.value||!m}>
                    ${l.value?`Scheduling…`:`Schedule job`}
                </button>
            </div>

            ${c.value&&u`<div class="jobs-success">${c.value}</div>`}
            ${s.value&&u`<div class="jobs-error">${s.value}</div>`}

            <div class="jobs-divider"></div>

            ${go.value.length===0?u`<div class="jobs-empty">No scheduled jobs</div>`:go.value.map(e=>u`
                    <div class="job-item">
                        <div class="job-prompt">${e.prompt||e.task||`(no prompt)`}</div>
                        <div class="job-meta">
                            <span>${No(e.schedule?.cron)||(e.schedule?.type===`once`?`Once at `+hr(e.schedule.run_at):JSON.stringify(e.schedule))}</span>
                            ${e.next_run_at&&u`<span>Next: ${hr(e.next_run_at)}</span>`}
                            ${e.last_run_at&&u`<span>Last run: ${hr(e.last_run_at)}</span>`}
                            ${Mo(e)&&u`<span>${Mo(e)}</span>`}
                            ${e.last_error&&u`<span class="job-last-error">Last error: ${e.last_error}</span>`}
                        </div>
                        <span class="tag job-status job-status-${e.status||`active`}">${jo(e)}</span>
                        ${Ao(e.status||`active`)&&!e.optimistic&&u`
                            <button class="job-cancel" onClick=${()=>g(e.id)}>Cancel</button>
                        `}
                    </div>
                `)}
        </div>
    `}var zo=(e,t=50)=>O(`/audit?session_id=${e}&limit=${t}`),Bo=50;async function Vo(e){if(!x.value){R.value=null;return}try{let t=await zo(x.value,e);R.value=t.events||t||[]}catch{R.value=[]}}function Ho(){let e=i(Bo),t=i(!1);r(()=>{K.value===`audit`&&(e.value=Bo,Vo(Bo))},[K.value,x.value]);let n=async()=>{t.value=!0;try{let t=e.value+Bo;e.value=t,await Vo(t)}catch(e){console.error(`[AuditTab] loadMore failed:`,e)}finally{t.value=!1}};if(!x.value)return u`<div class="empty-state">No session selected</div>`;if(R.value===null)return u`<div class="loading-state">Loading...</div>`;if(R.value.length===0)return u`<div class="empty-state">No audit events</div>`;let a=R.value.length>=e.value;return u`
        <div>
            ${R.value.map((e,t)=>u`
                <div class="audit-event" key=${e.id||`audit-${e.timestamp||``}-${t}`}>
                    <span class="audit-tool">${e.tool||e.action||`unknown`}</span>
                    <span class="${e.decision===`deny`?`audit-deny`:e.decision===`error`?`audit-error`:`audit-allow`}">
                        ${e.decision===`deny`?`denied`:e.decision===`error`?`error`:`allowed`}
                    </span>
                    ${e.timestamp&&u`<span class="audit-time">${hr(e.timestamp)}</span>`}
                    ${e.params&&u`
                        <div class="audit-params">${JSON.stringify(e.params).slice(0,120)}</div>
                    `}
                </div>
            `)}
            ${a&&u`
                <button class="audit-load-more"
                        onClick=${n}
                        disabled=${t.value}>
                    ${t.value?`Loading...`:`Load more`}
                </button>
            `}
        </div>
    `}var Uo=50,Wo={completed:`ok`,failed:`fail`,cancelled:`off`,running:`busy`,queued:`idle`},Go={user:`user`,scheduled:`scheduled`,subagent:`subagent`,dm:`dm`,notification:`notif`,telegram:`telegram`},Ko={chat:`chat`,dm:`dm`,subagent:`sub`,job:`job`,notification:`notif`,telegram:`tg`};function qo(e){if(e==null)return`--`;if(e<1e3)return e+`ms`;if(e<6e4)return(e/1e3).toFixed(1)+`s`;let t=Math.floor(e/6e4),n=Math.round(e%6e4/1e3);return t+`m`+(n>0?n+`s`:``)}function Jo(e){return e==null?`--`:e>=1e4?(e/1e3).toFixed(0)+`k`:e>=1e3?(e/1e3).toFixed(1)+`k`:String(e)}function Yo(e){if(!e)return``;let t=Date.now()-new Date(e).getTime();if(t<0)return`just now`;let n=Math.floor(t/1e3);if(n<60)return n+`s ago`;let r=Math.floor(n/60);if(r<60)return r+`m ago`;let i=Math.floor(r/60);return i<24?i+`h ago`:Math.floor(i/24)+`d ago`}function Xo(){let e=i([]),t=i(!1),n=i(``),a=async()=>{if(!N.value){e.value=[];return}t.value=!0,n.value=``;try{let t=await st(N.value,Uo);e.value=t.runs||[]}catch(t){console.error(`[RunsTab] fetch failed:`,t),n.value=t.error?.message||t.message||`Failed to load runs`,e.value=[]}finally{t.value=!1}};return r(()=>{K.value===`runs`&&a()},[K.value,N.value,qe.value]),N.value?t.value&&e.value.length===0?u`<div class="loading-state">Loading runs...</div>`:n.value?u`
            <div>
                <div class="runs-tab-error">${n.value}</div>
                <button class="btn btn-quiet runs-tab-retry" type="button" onClick=${a}>Retry</button>
            </div>
        `:e.value.length===0?u`<div class="runs-tab-empty">No runs yet</div>`:u`
        <div class="runs-tab">
            <div class="runs-tab-header">
                <span class="runs-tab-count">${e.value.length} run${e.value.length===1?``:`s`}</span>
                <button class="icon-btn runs-tab-refresh" type="button" onClick=${a}
                        disabled=${t.value} title="Refresh" aria-label="Refresh runs">
                    <${yn} />
                </button>
            </div>
            <div class="runs-tab-list">
                ${e.value.map(e=>u`
                    <div class="runs-tab-row runs-tab-row--${e.status||`unknown`}"
                         key=${e.run_id}
                         role="button" tabindex="0"
                         onClick=${()=>e.session_id&&W(e.session_id)}
                         onKeyDown=${t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),e.session_id&&W(e.session_id))}}
                         title=${`Run `+e.run_id.slice(0,8)+` | Session `+(e.session_id||``).slice(0,8)}>
                        <div class="runs-tab-row-top">
                            <span class="lamp lamp--${Wo[e.status]||`idle`}" aria-hidden="true"></span>
                            <span class="runs-tab-status">${e.status||`unknown`}</span>
                            <span class="runs-tab-trigger runs-tab-trigger--${e.trigger||`user`}">
                                ${Go[e.trigger]||e.trigger||`user`}
                            </span>
                            <span class="runs-tab-session-type">
                                ${Ko[e.session_type]||e.session_type||``}
                            </span>
                            <span class="runs-tab-time">${Yo(e.ts)}</span>
                        </div>
                        <div class="runs-tab-row-bottom">
                            <span class="runs-tab-duration">${qo(e.duration_ms)}</span>
                            <span class="runs-tab-tools">${e.tool_call_count==null?``:e.tool_call_count+` tools`}</span>
                            <span class="runs-tab-tokens">
                                ${e.usage?Jo(e.usage.prompt_tokens)+` in / `+Jo(e.usage.completion_tokens)+` out`+(typeof e.usage.reasoning_tokens==`number`&&e.usage.reasoning_tokens>0?` (+`+Jo(e.usage.reasoning_tokens)+` reasoning)`:``)+(typeof e.usage.cache_read_input_tokens==`number`&&e.usage.cache_read_input_tokens>0?` (`+Jo(e.usage.cache_read_input_tokens)+` cached)`:``):``}
                            </span>
                        </div>
                    </div>
                `)}
            </div>
        </div>
    `:u`<div class="runs-tab-empty">No agent selected</div>`}function Zo(e,t=50,n=null){let r=`/agents/${e}/timeline?limit=${t}`;return n&&(r+=`&before=${encodeURIComponent(n)}`),O(r)}var Qo=50,$o={run_started:`started`,run_completed:`completed`,run_failed:`failed`,run_cancelled:`cancelled`,run_ended:`ended`,tool_call:`tool`,message_received:`message`,message_sent:`sent`,marker:`marker`},es={chat:`chat`,dm:`dm`,subagent:`sub`,job:`job`,notification:`notif`,telegram:`tg`,episodic:`epis`};function ts(e){if(!e)return``;let t=Date.now()-new Date(e).getTime();if(t<0)return`just now`;let n=Math.floor(t/1e3);if(n<60)return n+`s ago`;let r=Math.floor(n/60);if(r<60)return r+`m ago`;let i=Math.floor(r/60);return i<24?i+`h ago`:Math.floor(i/24)+`d ago`}function ns(e){return e?new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}):``}function rs(e){if(!e)return``;let t=new Date(e),n=new Date,r=new Date;return r.setDate(r.getDate()-1),t.toDateString()===n.toDateString()?`Today`:t.toDateString()===r.toDateString()?`Yesterday`:t.toLocaleDateString([],{weekday:`short`,month:`short`,day:`numeric`})}function is(){let e=i([]),t=i(!1),n=i(!1),a=i(``),o=i(!1),s=i(null),c=async(r=!1)=>{if(!N.value){e.value=[];return}r?n.value=!0:t.value=!0,a.value=``;try{let t=r?s.value:null,n=await Zo(N.value,Qo,t),i=n.events||[];r?e.value=[...e.value,...i]:e.value=i,o.value=n.pagination?.has_more||!1,s.value=n.pagination?.next_before||null}catch(t){console.error(`[TimelineTab] fetch failed:`,t),a.value=t.error?.message||t.message||`Failed to load timeline`,r||(e.value=[])}finally{t.value=!1,n.value=!1}};if(r(()=>{K.value===`timeline`&&c(!1)},[K.value,N.value]),!N.value)return u`<div class="tl-empty">No agent selected</div>`;if(t.value&&e.value.length===0)return u`<div class="loading-state">Loading timeline...</div>`;if(a.value)return u`
            <div>
                <div class="tl-error">${a.value}</div>
                <button class="btn btn-quiet tl-retry" type="button" onClick=${()=>c(!1)}>Retry</button>
            </div>
        `;if(e.value.length===0)return u`<div class="tl-empty">No activity yet</div>`;let l=new Set;{let t=``;for(let n of e.value){let e=rs(n.timestamp);e!==t&&(l.add(n),t=e)}}return u`
        <div class="tl-tab">
            <div class="tl-header">
                <span class="tl-count">${e.value.length} event${e.value.length===1?``:`s`}</span>
                <button class="icon-btn tl-refresh" type="button" onClick=${()=>c(!1)}
                        disabled=${t.value} title="Refresh" aria-label="Refresh timeline">
                    <${yn} />
                </button>
            </div>
            <div class="tl-list">
                ${e.value.map((e,t)=>{let n=rs(e.timestamp),r=l.has(e),i=e.event_type===`tool_call`,a=e.event_type===`run_started`||e.event_type===`run_completed`||e.event_type===`run_failed`||e.event_type===`run_cancelled`||e.event_type===`run_ended`,o=e.metadata?.tool_name,s=e.event_type+`-`+e.timestamp+`-`+(e.run_id||``)+`-`+t+(o?`-`+o:``);return u`
                        ${r&&u`
                            <div class="tl-date-group" key=${`g-`+n}>${n}</div>
                        `}
                        <div class="tl-event tl-event--${e.event_type}${i?` tl-event--indent`:``}${a?` tl-event--run`:``}"
                             key=${s}
                             role="button" tabindex="0"
                             onClick=${()=>W(e.session_id)}
                             onKeyDown=${t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),W(e.session_id))}}
                             title=${`Session `+(e.session_id||``).slice(0,8)+(e.run_id?` | Run `+e.run_id.slice(0,8):``)}>
                            <span class="tl-time">${ns(e.timestamp)}</span>
                            <span class="tl-icon tl-icon--${e.event_type}" aria-hidden="true"></span>
                            <span class="tl-session-badge tl-session-badge--${e.session_type||`chat`}">
                                ${es[e.session_type]||e.session_type||`chat`}
                            </span>
                            <span class="tl-event-label">${$o[e.event_type]||e.event_type}</span>
                            <span class="tl-ago">${ts(e.timestamp)}</span>
                        </div>
                        ${e.summary&&u`
                            <div class="tl-summary${i?` tl-summary--indent`:``}"
                                 onClick=${()=>W(e.session_id)}>
                                ${e.summary}
                            </div>
                        `}
                    `})}
            </div>
            ${o.value&&u`
                <button class="tl-load-more"
                        onClick=${()=>c(!0)}
                        disabled=${n.value}>
                    ${n.value?`Loading...`:`Load more`}
                </button>
            `}
        </div>
    `}var Z=[{id:`workspace`,label:`Workspace`},{id:`timeline`,label:`Timeline`},{id:`runs`,label:`Runs`},{id:`audit`,label:`Audit`},{id:`agents`,label:`Agents`},{id:`jobs`,label:`Jobs`}];function as({tab:e}){return e===`agents`?u`<${oo} />`:e===`workspace`?u`<${ho} />`:e===`runs`?u`<${Xo} />`:e===`jobs`?u`<${Ro} />`:e===`audit`?u`<${Ho} />`:e===`timeline`?u`<${is} />`:null}function os(){let e=G.value;G.value=null;let t=e=>e&&e.getClientRects().length>0,n=Array.from(document.querySelectorAll(`[data-opens-view="${e}"]`)).find(t)||[document.querySelector(`.topbar [aria-controls="sidebar"]`)].find(t);n&&n.focus({preventScroll:!0})}function ss(e){e.key!==`Escape`||e.isComposing||e.target.closest(`textarea, input, select, [contenteditable="true"]`)||(e.stopPropagation(),os())}function cs(e){G.value!==e&&nr(e)}function ls(e){let t=Z.findIndex(t=>`panel-tab-`+t.id===e.target.id),n=t>=0?t:Z.findIndex(e=>e.id===K.value),r=-1;if(e.key===`ArrowRight`?r=(n+1)%Z.length:e.key===`ArrowLeft`?r=(n-1+Z.length)%Z.length:e.key===`Home`?r=0:e.key===`End`&&(r=Z.length-1),r<0)return;e.preventDefault(),cs(Z[r].id);let i=document.getElementById(`panel-tab-`+Z[r].id);i&&i.focus()}function us(){if(!G.value)return null;let e=K.value;return u`
        <aside id="panel" class="open" aria-label="Inspector"
               onKeyDown=${ss}>
            <div class="panel-header">
                <div class="panel-tabs" role="tablist" aria-label="Inspector views"
                     onKeyDown=${ls}>
                    ${Z.map(t=>u`
                        <button class="panel-tab ${e===t.id?`active`:``}" type="button"
                                key=${t.id}
                                role="tab"
                                id=${`panel-tab-`+t.id}
                                aria-selected=${e===t.id}
                                aria-controls="panel-body"
                                tabindex=${e===t.id?0:-1}
                                onClick=${()=>cs(t.id)}>${t.label}</button>
                    `)}
                </div>
                <button class="icon-btn panel-close-btn" type="button"
                        title="Close inspector" aria-label="Close inspector"
                        onClick=${os}><${tn} /></button>
            </div>
            <div class="panel-body" id="panel-body" role="tabpanel"
                 aria-labelledby=${`panel-tab-`+e}>
                <${as} tab=${e} />
            </div>
        </aside>
    `}var ds=()=>O(`/auth/keys`),fs=(e,t)=>v(`/auth/keys`,{provider:e,key:t}),ps=e=>d(`/auth/keys/${e}`);function ms(e,t){let n=e;for(let e of t){if(n==null)return;n=n[e]}return n}function hs(e,t,n){let r=e;for(let e=0;e<t.length-1;e+=1)r[t[e]]=r[t[e]]||{},r=r[t[e]];r[t[t.length-1]]=n}var gs=e=>e==null?``:String(e),Q={int:{init:gs,delta:(e,t)=>{let n=parseInt(e,10);return!isNaN(n)&&n!==t?n:void 0}},float:{init:gs,delta:(e,t)=>{let n=parseFloat(e);return!isNaN(n)&&n!==t?n:void 0}},choice:e=>({init:t=>t||e,delta:(e,t)=>e&&e!==(t||``)?e:void 0}),text:{init:e=>e||``,delta:(e,t)=>e===(t||``)?void 0:e},required:{init:e=>e||``,delta:(e,t)=>{let n=e.trim();return n&&n!==(t||``)?n:void 0}},bool:e=>({init:t=>t??e,delta:(e,t)=>e===t?void 0:e}),toggled:e=>({init:t=>t==null?e:!!t,delta:(t,n)=>t!==(n==null?e:!!n)&&t!==!!n?t:void 0})},_s={init:gs,delta:(e,t)=>{let n=parseInt(e,10);return e!==``&&!isNaN(n)&&n!==t?n:void 0}},vs=[{key:`model`,section:`models`,path:[`model`],...Q.required},{key:`provider`,section:`models`,path:[`provider`],...Q.required},{key:`summaryModel`,section:`summaries`,path:[`context`,`summary_model`],...Q.text},{key:`summaryProvider`,section:`summaries`,path:[`context`,`summary_provider`],...Q.text},{key:`anthropicThinking`,section:`reasoning`,path:[`llm`,`anthropic`,`thinking_budget_tokens`],..._s},{key:`anthropicCache`,section:`reasoning`,path:[`llm`,`anthropic`,`prompt_cache_enabled`],...Q.toggled(!0)},{key:`openaiEffort`,section:`reasoning`,path:[`llm`,`openai`,`reasoning_effort`],...Q.text},{key:`geminiThinking`,section:`reasoning`,path:[`llm`,`gemini`,`thinking_budget`],..._s},{key:`geminiCache`,section:`reasoning`,path:[`llm`,`gemini`,`cache_enabled`],...Q.toggled(!0)},{key:`geminiCacheTtl`,section:`reasoning`,path:[`llm`,`gemini`,`cache_ttl_seconds`],..._s},{key:`strategy`,section:`context`,path:[`context`,`strategy`],...Q.choice(`truncate`)},{key:`maxInputTokens`,section:`context`,path:[`context`,`max_input_tokens`],...Q.int},{key:`compactTrigger`,section:`context`,path:[`context`,`compact_trigger_pct`],...Q.float},{key:`compactRetain`,section:`context`,path:[`context`,`compact_retain_pct`],...Q.float},{key:`shellPolicy`,section:`tools`,path:[`tools`,`shell_policy`],...Q.choice(`sandboxed`)},{key:`sandboxRoot`,section:`tools`,path:[`tools`,`sandbox_root`],...Q.text},{key:`toolTimeout`,section:`tools`,path:[`tools`,`timeout_secs`],...Q.int},{key:`maxOutputBytes`,section:`tools`,path:[`tools`,`max_output_bytes`],...Q.int},{key:`maxMessages`,section:`sessions`,path:[`session`,`max_messages`],...Q.int},{key:`maxContextTokens`,section:`sessions`,path:[`session`,`max_context_tokens`],...Q.int},{key:`idleTimeout`,section:`sessions`,path:[`session`,`idle_timeout_secs`],...Q.int},{key:`autoArchive`,section:`sessions`,path:[`session`,`auto_archive`],...Q.bool(!0)},{key:`archiveTtl`,section:`sessions`,path:[`session`,`archive_ttl_secs`],...Q.int}];function ys(e){let t={};for(let n of vs)t[n.key]=n.init(ms(e||{},n.path));return t}function bs(e,t){let n={},r=[],i=[];for(let a of vs){let o=a.delta(e[a.key],ms(t||{},a.path));o!==void 0&&(hs(n,a.path,o),r.push(a.key),i.includes(a.section)||i.push(a.section))}return{body:n,changed:r,sections:i}}function xs(e){let t={},n=t=>e[t]===``?NaN:Number(e[t]),r=n(`maxInputTokens`);if(r<=0&&(t.maxInputTokens=`Must be greater than 0.`),e.strategy===`compact`){let r=n(`compactTrigger`),i=n(`compactRetain`);(r<.5||r>.95)&&(t.compactTrigger=`Must be between 0.50 and 0.95.`),i<.2||i>.6?t.compactRetain=`Must be between 0.20 and 0.60.`:!isNaN(r)&&i>r-.1+1e-9&&(t.compactRetain=`Must be at least 0.10 below the trigger (${e.compactTrigger}).`)}let i=n(`maxContextTokens`);!isNaN(r)&&i<r&&(t.maxContextTokens=`Must be at least the context input budget (${r.toLocaleString()}).`),n(`toolTimeout`)<=0&&(t.toolTimeout=`Must be greater than 0.`),n(`geminiCacheTtl`)<=0&&(t.geminiCacheTtl=`Must be greater than 0.`);let a=(e.summaryModel||``).trim()!==``,o=(e.summaryProvider||``)!==``;return a&&!o&&(t.summaryProvider=`Choose a provider for the summary model.`),o&&!a&&(t.summaryModel=`Name a model for the summary provider.`),t}function Ss(e,t,n){let r=!!e&&!e.ok,i=!!t&&!t.ok,a=[...e?.reasons||[],...t?.reasons||[]];return r&&i?{title:`Not saved.`,items:a}:r?{title:t?`Debug mode saved. Server settings not saved.`:`Not saved.`,items:a}:i?{title:e?`Server settings saved. Debug mode not saved.`:`Debug mode not saved.`,items:a}:e&&!n?{title:`Saved, but not read back.`,items:[`The stored values could not be read from the server, so the fields you changed still show as unsaved. Saving again is harmless and reads them again.`]}:null}var Cs=[`openai`,`anthropic`,`openrouter`,`gemini`],ws=[{id:`keys`,label:`API keys`,lead:`One key per provider. A key is stored when you save its row, and every run after that uses it, Telegram-triggered runs included.`},{id:`models`,label:`Models`,lead:`What agents run on unless they set their own in Agent settings.`},{id:`summaries`,label:`Summaries`,lead:`${Na} Agents can override both in Agent settings.`,group:!0},{id:`reasoning`,label:`Reasoning`,title:`Reasoning and caching`,lead:`Defaults for each provider. ${Ma(`block`)}`},{id:`context`,label:`Context`,lead:`How conversation history is fitted into the model’s context window.`},{id:`tools`,label:`Tools`,lead:`How tools run, for every agent.`},{id:`sessions`,label:`Sessions`,lead:`Not enforced yet. The server stores these values but nothing reads them, so no session is capped, archived or deleted because of them.`},{id:`diagnostics`,label:`Diagnostics`,lead:`What the server is running, and what it records.`}],Ts=(e,t)=>e.error?.message||e.message||t;function Es({keys:e,failed:t,defaultProvider:n,onChanged:r}){let a=i(null),o=i(null),s=i(``),c=i(!1),l=i({provider:null,text:``}),d=e=>{requestAnimationFrame(()=>{let t=document.getElementById(e);t&&t.focus()})},f=e=>d(`key-action-${e}`),p=e=>{a.value=e,o.value=null,s.value=``,l.value={provider:null,text:``},d(`key-input-${e}`)},m=e=>{a.value=null,s.value=``,f(e)},h=async e=>{let t=s.value.trim();if(t){c.value=!0,l.value={provider:null,text:``};try{await fs(e,t),await r(),m(e)}catch(t){l.value={provider:e,text:Ts(t,`The key was not saved.`)}}finally{c.value=!1}}},g=async e=>{c.value=!0,l.value={provider:null,text:``};try{await ps(e),await r(),o.value=null,f(e)}catch(t){l.value={provider:e,text:Ts(t,`The key was not removed.`)}}finally{c.value=!1}};return u`
        ${t&&u`
            <p class="sf-warn sf-warn--block" role="alert">
                The stored keys could not be read, so the list below may be out of date.
                <button class="link-btn" type="button" onClick=${r}>Try again</button>
            </p>
        `}
        <ul class="key-list">
            ${Cs.map(t=>{let r=e.find(e=>e.provider===t),i=!!r?.configured,_=i&&r.source===`secrets`,v=pa(t);return u`
                    <li class="key-row" key=${t}>
                        <div class="key-id">
                            <span class="key-name">${v}</span>
                            ${t===n&&u`<span class="tag" title="Agents use this provider unless they set their own">Default provider</span>`}
                        </div>

                        ${a.value===t?u`
                            <div class="key-edit">
                                <input class="settings-input" type="password"
                                       autocomplete="off" spellcheck="false"
                                       id=${`key-input-${t}`}
                                       aria-label=${`${v} API key`}
                                       placeholder="Paste the key"
                                       value=${s.value}
                                       onInput=${e=>{s.value=e.target.value}}
                                       onKeyDown=${e=>{e.key===`Enter`&&h(t),e.key===`Escape`&&(e.stopPropagation(),m(t))}} />
                                <button class="btn btn-primary" type="button" onClick=${()=>h(t)}
                                        disabled=${c.value||!s.value.trim()}>
                                    ${c.value?`Saving…`:`Save key`}
                                </button>
                                <button class="btn btn-quiet" type="button" onClick=${()=>m(t)}>Cancel</button>
                            </div>
                        `:o.value===t?u`
                            <div class="key-state">
                                <span class="key-confirm">Remove the stored ${v} key? Runs on ${v} will fail without one.</span>
                            </div>
                            <div class="key-actions">
                                <button class="btn btn-danger" type="button"
                                        disabled=${c.value}
                                        onClick=${()=>g(t)}>Remove key</button>
                                <button class="btn btn-quiet" type="button" id=${`key-keep-${t}`}
                                        onClick=${()=>{o.value=null,f(t)}}>Keep</button>
                            </div>
                        `:u`
                            <div class="key-state">
                                <span class="lamp ${i?`lamp--ok`:`lamp--off`}" aria-hidden="true"></span>
                                ${i?u`<span>Stored</span><code class="key-masked">${r.key||``}</code>`:u`<span class="key-none">No key</span>`}
                            </div>
                            <div class="key-actions">
                                <button class="btn btn-quiet" type="button" id=${`key-action-${t}`}
                                        aria-label=${`${i?`Replace`:`Add`} ${v} key`}
                                        onClick=${()=>p(t)}>
                                    ${i?`Replace`:`Add key`}
                                </button>
                                ${_&&u`
                                    <button class="btn key-remove" type="button"
                                            aria-label=${`Remove ${v} key`}
                                            onClick=${()=>{o.value=t,l.value={provider:null,text:``},d(`key-keep-${t}`)}}>Remove</button>
                                `}
                            </div>
                        `}
                        ${l.value.provider===t&&u`
                            <p class="sf-warn key-error" role="alert">${l.value.text}</p>
                        `}
                    </li>
                `})}
        </ul>
    `}function Ds(e,t){let n=e.llm_providers&&e.llm_providers.length>0?e.llm_providers:Cs;return(t&&!n.includes(t)?[...n,t]:n).map(e=>u`<option value=${e} key=${e}>${pa(e)}</option>`)}function Os({open:e,section:t=`keys`,onClose:n}){let a=i(t),o=i(ys({})),s=i(!1),c=i([]),l=i(!1),d=i(!1),f=i(``),p=i(null),m=async()=>{try{let e=await ds();c.value=e.keys||[],l.value=!1}catch(e){console.error(`[auth] list keys failed:`,e),l.value=!0}},h=()=>{let e=P.value.find(e=>e.id===N.value);return!!(e&&e.debug_mode)},g=()=>{o.value=ys(I.value),s.value=h()};if(r(()=>{e&&(a.value=ws.some(e=>e.id===t)?t:`keys`,f.value=``,p.value=null,g(),m())},[e]),!e)return null;let _=I.value,v=_.tools||{},y=_.logging||{},b=_.llm||{},x=o.value,S=e=>t=>{o.value={...o.value,[e]:t},f.value=``},C=bs(x,_),w=xs(x),T=P.value.find(e=>e.id===N.value),ee=T?xa(T.debug_mode,s.value):{},E=Object.keys(ee).length>0,D=e=>C.changed.includes(e),te=C.changed.length+ +!!E,O=E&&!C.sections.includes(`diagnostics`)?[...C.sections,`diagnostics`]:C.sections,ne=async()=>{d.value=!0,f.value=``;let e=x,t=null,n=null,r=!0;if(C.changed.length>0){try{await ht(C.body),t={ok:!0,reasons:[]}}catch(e){t={ok:!1,reasons:Array.isArray(e.errors)&&e.errors.length>0?e.errors:[e.message||`The server did not accept the request.`]}}if(t.ok&&(r=await gt(),r)){let t=ys(I.value),n={...o.value};for(let r of C.changed)n[r]===e[r]&&(n[r]=t[r]);o.value=n}}if(E){try{await aa(T.id,ee),n={ok:!0,reasons:[]}}catch(e){n={ok:!1,reasons:[Ts(e,`The server did not accept the request.`)]}}if(n.ok)try{let e=await ra();if(!e||!Array.isArray(e.agents))throw Error(`no agent list`);Ue(e.agents)}catch(e){console.error(`[agents] refresh after debug save failed:`,e),Ue(P.value.map(e=>e.id===T.id?{...e,...ee}:e))}}d.value=!1;let i=Ss(t,n,r);p.value=i,!i&&(f.value=`Saved. Applies from the next run.`,bs(o.value,I.value).changed.length+Object.keys(xa(h(),s.value)).length===0&&Ua(`settings`))},re=e=>!l.value&&c.value.length>0&&Cs.includes(e)&&!c.value.find(t=>t.provider===e)?.configured,k=(e,t)=>u`
        No ${pa(e)} key is stored, so ${t} will fail.
        ${` `}<button class="link-btn" type="button" onClick=${()=>{a.value=`keys`}}>Add a key</button>
    `,A=v.enabled||_.enabled_tools||[],ie=[{value:`truncate`,label:`Truncate`,desc:`Drop the oldest messages to fit the budget.`},{value:`compact`,label:`Compact`,desc:`Summarise older history and keep recent messages word for word.`}];ie.some(e=>e.value===x.strategy)||ie.push({value:x.strategy,label:x.strategy,desc:`The current value, set outside this dialog.`});let ae=[{value:`sandboxed`,label:`Sandboxed`,desc:`Keeps the shell in the project root and, on Linux, under Landlock.`},{value:`unrestricted`,label:`Unrestricted`,desc:`Removes both limits, for every agent.`}];ae.some(e=>e.value===x.shellPolicy)||ae.push({value:x.shellPolicy,label:x.shellPolicy,desc:`The current value, set outside this dialog.`});let oe=u`
        <datalist id="model-suggestions">
            ${la.map(e=>u`<option value=${e} key=${e}></option>`)}
        </datalist>
    `,se={keys:()=>u`
            <${Es} keys=${c.value} failed=${l.value}
                        defaultProvider=${_.provider} onChanged=${m} />
        `,models:()=>u`
            <${Y} id="set-provider" label="Provider" changed=${D(`provider`)}
                      warn=${re(x.provider)&&k(x.provider,`runs on it`)}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${x.provider}
                            onChange=${e=>S(`provider`)(e.target.value)}>
                        ${Ds(_,x.provider)}
                    </select>
                `}
            <//>
            <${Y} id="set-model" label="Model" changed=${D(`model`)}
                      hint="Any model id the provider accepts, for example claude-sonnet-4-6."
                      below=${x.model.trim()&&u`
                          <p class="sf-readback"><${ha} modelId=${x.model.trim()} /></p>
                      `}>
                ${e=>u`
                    <input ...${e} class="settings-input sf-mono" type="text"
                           list="model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder=${_.model||`model id`}
                           value=${x.model}
                           onInput=${e=>S(`model`)(e.target.value)} />
                    ${oe}
                `}
            <//>
        `,summaries:()=>u`
            <${Y} id="set-summary-provider" label="Provider"
                      changed=${D(`summaryProvider`)}
                      warn=${w.summaryProvider||re(x.summaryProvider)&&k(x.summaryProvider,`summaries`)}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${x.summaryProvider}
                            onChange=${e=>S(`summaryProvider`)(e.target.value)}>
                        <option value="">Same as the agent</option>
                        ${Ds(_,x.summaryProvider)}
                    </select>
                `}
            <//>
            <${Y} id="set-summary-model" label="Model"
                      changed=${D(`summaryModel`)} warn=${w.summaryModel}
                      below=${x.summaryModel.trim()&&u`
                          <p class="sf-readback"><${ha} modelId=${x.summaryModel.trim()} /></p>
                      `}>
                ${e=>u`
                    <input ...${e} class="settings-input sf-mono" type="text"
                           list="model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder="Same as the agent"
                           value=${x.summaryModel}
                           onInput=${e=>S(`summaryModel`)(e.target.value)} />
                    ${oe}
                `}
            <//>
        `,reasoning:()=>u`
            <${Wa} title="Anthropic">
                <${Y} id="set-anthropic-thinking" label="Thinking budget"
                          changed=${D(`anthropicThinking`)}
                          hint="Extended-thinking budget. 0 turns it off; blank keeps the current value.">
                    ${e=>u`
                        <${X} attrs=${e} unit="tokens" min="0" step="1024"
                            placeholder=${b.anthropic?.thinking_budget_tokens==null?`unset`:String(b.anthropic.thinking_budget_tokens)}
                            value=${x.anthropicThinking} onInput=${S(`anthropicThinking`)} />
                    `}
                <//>
                <${Y} id="set-anthropic-cache" label="Prompt cache"
                          changed=${D(`anthropicCache`)}
                          hint="Caches the stable request prefix for 5 minutes.">
                    ${e=>u`<${Ga} attrs=${e} checked=${x.anthropicCache} onChange=${S(`anthropicCache`)} />`}
                <//>
            <//>

            <${Wa} title="OpenAI and OpenRouter">
                <${Y} id="set-openai-effort" label="Reasoning effort"
                          changed=${D(`openaiEffort`)}
                          hint="Reasoning models only (o-series, GPT-5, Grok); dropped on any other model.">
                    ${e=>u`
                        <select ...${e} class="settings-select sf-select--short" value=${x.openaiEffort}
                                onChange=${e=>S(`openaiEffort`)(e.target.value)}>
                            <option value="">No override</option>
                            <option value="minimal">Minimal</option>
                            <option value="low">Low</option>
                            <option value="medium">Medium</option>
                            <option value="high">High</option>
                        </select>
                    `}
                <//>
            <//>

            <${Wa} title="Gemini">
                <${Y} id="set-gemini-thinking" label="Thinking budget"
                          changed=${D(`geminiThinking`)}
                          hint="Extended-thinking budget. 0 turns it off; blank keeps the current value.">
                    ${e=>u`
                        <${X} attrs=${e} unit="tokens" min="0" step="1024"
                            placeholder=${b.gemini?.thinking_budget==null?`unset`:String(b.gemini.thinking_budget)}
                            value=${x.geminiThinking} onInput=${S(`geminiThinking`)} />
                    `}
                <//>
                <${Y} id="set-gemini-cache" label="Context cache"
                          changed=${D(`geminiCache`)}
                          hint="Needs a 32k-token prefix; below that Gemini ignores it.">
                    ${e=>u`<${Ga} attrs=${e} checked=${x.geminiCache} onChange=${S(`geminiCache`)} />`}
                <//>
                <${Y} id="set-gemini-ttl" label="Cache lifetime"
                          changed=${D(`geminiCacheTtl`)} warn=${w.geminiCacheTtl}
                          hint="How long Gemini keeps a cached prefix. Must be greater than 0.">
                    ${e=>u`
                        <${X} attrs=${e} unit="seconds" note=${Ja(x.geminiCacheTtl)}
                            min="1" step="60"
                            placeholder=${b.gemini?.cache_ttl_seconds==null?`300`:String(b.gemini.cache_ttl_seconds)}
                            value=${x.geminiCacheTtl} onInput=${S(`geminiCacheTtl`)} />
                    `}
                <//>
            <//>
        `,context:()=>u`
            <${Y} id="set-strategy" label="When history is too long" group
                      changed=${D(`strategy`)}>
                ${e=>u`
                    <${Ka} attrs=${e} name="set-strategy" value=${x.strategy}
                               options=${ie} onChange=${S(`strategy`)} />
                `}
            <//>
            <${Y} id="set-max-input" label="Input budget"
                      changed=${D(`maxInputTokens`)} warn=${w.maxInputTokens}
                      hint="Tokens per request. Set it to your model\u2019s context window.">
                ${e=>u`
                    <${X} attrs=${e} unit="tokens" size="lg" min="1" step="1000"
                        value=${x.maxInputTokens} onInput=${S(`maxInputTokens`)} />
                `}
            <//>
            ${x.strategy===`compact`&&u`
                <${Y} id="set-compact-trigger" label="Compact at"
                          changed=${D(`compactTrigger`)} warn=${w.compactTrigger}
                          hint="Compact once history fills this share of the budget. 0.50 to 0.95.">
                    ${e=>u`
                        <${X} attrs=${e} unit="of the budget" size="sm"
                            min="0.50" max="0.95" step="0.05"
                            value=${x.compactTrigger} onInput=${S(`compactTrigger`)} />
                    `}
                <//>
                <${Y} id="set-compact-retain" label="Keep afterwards"
                          changed=${D(`compactRetain`)} warn=${w.compactRetain}
                          hint="Recent history kept word for word. 0.20 to 0.60, and at least 0.10 below the trigger.">
                    ${e=>u`
                        <${X} attrs=${e} unit="of the budget" size="sm"
                            min="0.20" max="0.60" step="0.05"
                            value=${x.compactRetain} onInput=${S(`compactRetain`)} />
                    `}
                <//>
            `}
        `,tools:()=>u`
            <${Y} id="set-shell-policy" label="Shell" group
                      changed=${D(`shellPolicy`)}
                      warn=${x.shellPolicy===`unrestricted`&&`Every agent’s shell can reach the whole machine.`}>
                ${e=>u`
                    <${Ka} attrs=${e} name="set-shell-policy" value=${x.shellPolicy}
                               options=${ae} onChange=${S(`shellPolicy`)} />
                `}
            <//>
            <${Y} id="set-sandbox-root" label="Sandbox root"
                      changed=${D(`sandboxRoot`)}
                      hint="Gateway runs are rooted at the project root, not here. A path that doesn\u2019t exist makes runs fail.">
                ${e=>u`
                    <input ...${e} class="settings-input sf-mono" type="text" spellcheck="false"
                           placeholder="."
                           value=${x.sandboxRoot}
                           onInput=${e=>S(`sandboxRoot`)(e.target.value)} />
                `}
            <//>
            <div class="sf">
                <span class="sf-label">Enabled tools</span>
                <div class="sf-body">
                    ${A.length===0?u`<p class="sf-static">None reported.</p>`:u`
                            <ul class="sf-tags" aria-label=${`${A.length} enabled tools`}>
                                ${A.map(e=>u`<li class="tag sf-mono" key=${e}>${e}</li>`)}
                            </ul>
                        `}
                </div>
            </div>

            <!-- #112: both are validated and stored, and no tool reads them.
                 Saying so in one place beats two rows that look live. -->
            <${Wa} title="Not enforced yet"
                      note="The server stores these two values but no tool reads them, so setting them has no effect.">
                <${Y} id="set-tool-timeout" label="Tool timeout"
                          changed=${D(`toolTimeout`)} warn=${w.toolTimeout}>
                    ${e=>u`
                        <${X} attrs=${e} unit="seconds" note=${Ja(x.toolTimeout)} min="1"
                            value=${x.toolTimeout} onInput=${S(`toolTimeout`)} />
                    `}
                <//>
                <${Y} id="set-max-output" label="Output limit" changed=${D(`maxOutputBytes`)}>
                    ${e=>u`
                        <${X} attrs=${e} unit="bytes" size="lg" min="1"
                            value=${x.maxOutputBytes} onInput=${S(`maxOutputBytes`)} />
                    `}
                <//>
            <//>
        `,sessions:()=>u`
            <${Y} id="set-max-messages" label="Message limit" changed=${D(`maxMessages`)}>
                ${e=>u`
                    <${X} attrs=${e} unit="messages" min="1"
                        value=${x.maxMessages} onInput=${S(`maxMessages`)} />
                `}
            <//>
            <${Y} id="set-max-context" label="Context limit"
                      changed=${D(`maxContextTokens`)} warn=${w.maxContextTokens}
                      hint="At least the input budget under Context.">
                ${e=>u`
                    <${X} attrs=${e} unit="tokens" size="lg" min="1" step="1000"
                        value=${x.maxContextTokens} onInput=${S(`maxContextTokens`)} />
                `}
            <//>
            <${Y} id="set-idle-timeout" label="Idle timeout" changed=${D(`idleTimeout`)}>
                ${e=>u`
                    <${X} attrs=${e} unit="seconds" note=${Ja(x.idleTimeout)} min="0"
                        value=${x.idleTimeout} onInput=${S(`idleTimeout`)} />
                `}
            <//>
            <${Y} id="set-auto-archive" label="Auto-archive" changed=${D(`autoArchive`)}>
                ${e=>u`<${Ga} attrs=${e} checked=${x.autoArchive} onChange=${S(`autoArchive`)} />`}
            <//>
            <${Y} id="set-archive-ttl" label="Archive TTL" changed=${D(`archiveTtl`)}>
                ${e=>u`
                    <${X} attrs=${e} unit="seconds" note=${Ja(x.archiveTtl)} min="0"
                        value=${x.archiveTtl} onInput=${S(`archiveTtl`)} />
                `}
            <//>
        `,diagnostics:()=>u`
            <!-- Debug mode is the agent's, not the server's (#1003): it goes
                 to PUT /agents/{id}. It is kept here as well because this is
                 where an operator looks first for "show me the context". -->
            <${Wa} title="Context inspection">
                <${Y} id="set-debug"
                          label=${T?`Debug mode for ${T.name}`:`Debug mode`}
                          changed=${E}
                          hint=${T?`${ja} For the selected agent only; the same switch is in Agent settings.`:`Select an agent first. Debug mode is set per agent.`}>
                    ${e=>u`
                        <${Ga} attrs=${e} checked=${s.value} disabled=${!T}
                                   onChange=${e=>{s.value=e,f.value=``}} />
                    `}
                <//>
            <//>

            <${Wa} title="Logging" note=${u`Read here, changed in <code>alms.toml</code>. Restart the server afterwards.`}>
                <${qa} rows=${[[`File logging`,y.file_enabled==null?`Unknown`:y.file_enabled?`On`:`Off`],[`Level`,y.file_level||`Unknown`],[`Rotation`,y.rotation||`Unknown`],[`Directory`,y.log_dir||`data/logs/ (the default)`]]} />
            <//>

            <${Wa} title="Server">
                <${qa} rows=${[[`Version`,_.version||`Unknown`],[`Base URL`,_.base_url||`Unknown`],[`Default posture`,_.posture||`Unknown`],[`Stream timeout`,`${_.stream_chunk_timeout_secs||180} seconds`],[`Reference`,u`<code>docs/config.md</code>`]]} />
            <//>
        `};return u`
        <${Va}
            name="settings"
            title="Settings"
            lead=${u`
                Changes apply from the next run. Telegram-triggered runs take only the API keys from here; the rest they always read from <code>alms.toml</code> and the environment.
            `}
            sections=${ws}
            active=${a.value}
            onSelect=${e=>{a.value=e}}
            unsaved=${O}
            onClose=${n}
            footer=${u`
                <${Ha} count=${te} saving=${d.value} saved=${f.value}
                            error=${p.value} onSave=${ne} onClose=${n} />
            `}>
            ${(se[a.value]||se.keys)()}
        <//>
    `}function ks({sessionId:e,onOpenSettings:t}){let n=Ce(e);return n?u`
        <div class="summary-failure-banner" role="status" data-code=${n.code}>
            <span class="lamp lamp--hold summary-failure-banner-icon" aria-hidden="true"></span>
            <div class="summary-failure-banner-body">
                <div class="summary-failure-banner-text">${n.message}</div>
                <div class="summary-failure-banner-note">
                    Your chat keeps working. Older messages just aren't being condensed.
                </div>
            </div>
            <button type="button" class="btn btn-quiet summary-failure-banner-action" onClick=${t}>
                Open Settings
            </button>
            <button type="button" class="icon-btn summary-failure-banner-dismiss"
                    aria-label="Dismiss summary warning" title="Dismiss"
                    onClick=${He}>
                <${tn} />
            </button>
        </div>
    `:null}var As=`openrouter`;function js(e){let t=e&&e.keys;return Array.isArray(t)?t.some(e=>e&&e.configured===!0&&Cs.includes(e.provider)):!1}var Ms=`https://openrouter.ai/keys`;function Ns({onSaved:e,onSkip:t}){let n=i(``),a=i(``),o=i(!1),c=s(null);return r(()=>{c.current?.focus()},[]),u`
        <form class="onboard-card" onSubmit=${async t=>{t.preventDefault();let r=n.value.trim();if(r){o.value=!0,a.value=``;try{await fs(As,r),n.value=``,e()}catch(e){a.value=e.error?.message||e.message||`Failed to save key`}finally{o.value=!1}}}}>
            <div class="onboard-step">Step 1 of 2</div>
            <h2>Welcome to ALMS</h2>
            <p>
                An agent answers through an LLM provider, so it needs a key before it can reply
                at all. <strong>OpenRouter</strong> is the recommended one: it is the default
                provider, and one key there covers both defaults —${` `}
                <code>anthropic/claude-haiku-5.5</code> for chat and <code>google/gemma-4-31b-it</code> for
                summaries (compaction and episodic memory). Nothing else to configure.
            </p>
            <div>
                <div class="onboard-label-row">
                    <label>OpenRouter API key</label>
                    <a href=${Ms} target="_blank" rel="noopener noreferrer">Get a key</a>
                </div>
                <input type="password" autocomplete="off" placeholder="sk-or-..."
                    value=${n.value}
                    ref=${c}
                    onInput=${e=>{n.value=e.target.value}}
                    disabled=${o.value} />
                <div class="onboard-hint">
                    Applies to the running gateway immediately — no restart needed.
                </div>
            </div>
            <button class="onboard-btn" type="submit" disabled=${o.value||!n.value.trim()}>
                ${o.value?`Saving...`:`Save Key`}
            </button>
            <div>
                <button class="onboard-skip" type="button" onClick=${t} disabled=${o.value}>
                    Skip for now
                </button>
                <div class="onboard-hint">
                    A key declared in <code>alms.toml</code>${` `}
                    (<code>api_key_env</code> under <code>[llm.providers.openrouter]</code>)
                    works but is not visible from here. You can also set one later in
                    Settings.
                </div>
            </div>
            <div class="onboard-error">${a.value}</div>
            <p class="onboard-footnote">
                The provider, the chat model and the summary model can all be changed later in
                Settings, at the top of this page.
            </p>
        </form>
    `}function Ps({stepLabel:e,keySaved:t}){let n=i(``),a=i(``),o=i(!1),c=s(null);return r(()=>{c.current?.focus()},[]),u`
        <form class="onboard-card" onSubmit=${async e=>{e.preventDefault();let t=n.value.trim();if(t){if(!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?$/.test(t)){a.value=`Invalid name: letters, digits, hyphens only (1-64 chars, no trailing hyphen)`;return}o.value=!0,a.value=``;try{let e=await ia({name:t,is_default:!0});Ue((await ra()).agents||[]);let n=e.id||(P.value.find(e=>e.name===t)||{}).id;n?await Ut(n):console.warn(`[onboarding] POST /agents returned no id for agent:`,t,e)}catch(e){a.value=e.error?.message||e.message||`Failed to create agent`}finally{o.value=!1}}}}>
            ${e&&u`<div class="onboard-step">${e}</div>`}
            <h2>Name your agent</h2>
            ${t&&u`<div class="onboard-note">OpenRouter key saved — live now, no restart.</div>`}
            <p>Create your first agent to get started. The agent will introduce itself and learn about you in a short setup conversation.</p>
            <div>
                <label>Agent name</label>
                <input type="text" placeholder="my-agent"
                    value=${n.value}
                    ref=${c}
                    onInput=${e=>{n.value=e.target.value}}
                    disabled=${o.value} />
                <div class="onboard-hint">letters, digits, hyphens (1-64 chars)</div>
            </div>
            <button class="onboard-btn" type="submit" disabled=${o.value||!n.value.trim()}>
                ${o.value?`Creating...`:`Create Agent`}
            </button>
            <div class="onboard-error">${a.value}</div>
        </form>
    `}function Fs(){let e=i(`probing`),t=i(!1),n=i(!1);return r(()=>{let n=!1,r=r=>{n||(e.value=r,r===`key`&&(t.value=!0))};return ds().then(e=>r(js(e)?`name`:`key`)).catch(e=>{console.warn(`[onboarding] GET /auth/keys failed:`,e),r(`key`)}),()=>{n=!0}},[]),e.value===`probing`?u`
            <div id="onboarding">
                <div class="onboard-card">
                    <h2>Welcome to ALMS</h2>
                    <p class="onboard-hint">Checking configuration...</p>
                </div>
            </div>
        `:u`
        <div id="onboarding">
            ${e.value===`key`?u`<${Ns}
                    onSaved=${()=>{n.value=!0,e.value=`name`}}
                    onSkip=${()=>{e.value=`name`}} />`:u`<${Ps}
                    stepLabel=${t.value?`Step 2 of 2`:null}
                    keySaved=${n.value} />`}
        </div>
    `}function Is(e){if(!e)return``;if(e.status===`done`)return`Done`;if(e.status===`fail`)return`Failed`;if(e.status===`cancelled`)return`Cancelled`;let t=e.activity;if(!t||!t.kind)return`Starting…`;switch(t.kind){case`reasoning`:return`Reasoning…`;case`writing`:return`Writing…`;case`tool_start`:return t.tool?`Using ${t.tool}`:`Using tool`;case`tool_end`:return`Running…`;default:return`Running…`}}function Ls(){let e=Object.entries(me.value);return e.length===0?null:u`
        <div class="sa-bar" role="group" aria-label="Subagents">
            <span class="sa-bar-label">Subagents</span>
            ${e.map(([e,t])=>{let n=t.status===`running`,r=t.displayName||e,i=Is(t),a=()=>{t.sessionId&&ge(t.sessionId)},o=e=>{ba(e)&&a()},s=e=>{ya(e)&&(e.preventDefault(),a())},c=t.task?`${r}: ${t.task} — open subagent session`:`${r} — open subagent session`,l=Ae(t.sessionId),d=e=>t=>{if(t.stopPropagation(),t.key===`Escape`){t.preventDefault(),fe();return}(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),e(t))},f=e=>{e.stopPropagation(),ye(t.sessionId)},p=e=>{e.stopPropagation(),je(t.sessionId)},m=e=>{e.stopPropagation(),fe()};return u`
                    <div class="sa-chip ${n?`running`:t.status}"
                         role="button"
                         tabindex="0"
                         title=${c}
                         onClick=${o}
                         onKeyDown=${s}>
                        <span class="lamp lamp--${n?`busy`:t.status===`done`?`ok`:`fail`}"
                              aria-hidden="true"></span>
                        <span class="sa-chip-name">${r}</span>
                        ${i&&u`<span class="sa-chip-status">${i}</span>`}
                        ${be(t)&&(l?u`
                                <span class="sa-cancel-confirm-group" role="group"
                                      aria-label="Confirm cancel subagent">
                                    <span class="sa-cancel-confirm-label">Cancel?</span>
                                    <button class="sa-confirm-btn sa-confirm-yes"
                                            title="Yes, cancel this subagent"
                                            aria-label="Yes, cancel this subagent"
                                            onClick=${p}
                                            onKeyDown=${d(p)}>Yes</button>
                                    <button class="sa-confirm-btn sa-confirm-no"
                                            title="No, keep it running"
                                            aria-label="No, keep it running"
                                            onClick=${m}
                                            onKeyDown=${d(m)}>No</button>
                                </span>
                            `:u`
                                <button class="sa-chip-cancel"
                                        title="Cancel this subagent"
                                        aria-label="Cancel this subagent"
                                        onClick=${f}
                                        onKeyDown=${d(f)}>Cancel</button>
                            `)}
                    </div>
                `})}
        </div>
    `}var Rs=[{id:`workspace`,label:`Workspace`,title:`Workspace files for this agent`,Icon:$t},{id:`timeline`,label:`Timeline`,title:`Everything this agent has done, across sessions`,Icon:dn},{id:`runs`,label:`Runs`,title:`Runs by this agent`,Icon:un},{id:`audit`,label:`Audit`,title:`Tool decisions recorded for this session`,Icon:fn}];function zs(e,t,n,r){if(r>0)return{lamp:`hold`,text:r===1?`Waiting for your decision`:`Waiting for ${r} decisions`};let i=Be(e,t);return i?{lamp:`busy`,text:i}:n?{lamp:`busy`,text:`Running…`}:{lamp:`idle`,text:`Idle`}}function Bs(){let e=We.value,{phase:t,detail:n}=ke.value,r=!!F.value,a=k.value.filter(e=>e.type===`approval`).length,o=i(!1);if(!e)return null;let s=zs(t,n,r,a),c=G.value,l=E.value,d=l&&l.agent_id===e.id&&(l.session_type===`chat`||l.session_type===`telegram`);return u`
        <div class="session-head">
            <div class="session-head-id">
                <span class="lamp lamp--${s.lamp}" aria-hidden="true"></span>
                <h2 class="session-head-agent">${e.name}</h2>
                ${d&&u`
                    <span class="session-head-session" title=${`Session `+l.id}>${Kn(l)}</span>
                `}
                <span class="agent-status-label session-head-status session-head-status--${s.lamp}">${s.text}</span>
            </div>
            <div class="view-switch" role="group" aria-label="Inspect">
                ${Rs.map(({id:e,label:t,title:n,Icon:r})=>u`
                    <button class="view-btn ${c===e?`active`:``}" type="button" key=${e}
                            title=${n}
                            aria-label=${t}
                            aria-pressed=${c===e}
                            data-opens-view=${e}
                            onClick=${()=>nr(e)}>
                        <${r} />
                        <span class="view-btn-label">${t}</span>
                    </button>
                `)}
                <button class="view-btn" type="button"
                        title="Model, posture and other settings for this agent"
                        aria-label="Agent settings"
                        onClick=${()=>{o.value=!0}}>
                    <${pn} />
                    <span class="view-btn-label">Agent settings</span>
                </button>
            </div>

            ${o.value&&u`
                <${ro}
                    agent=${e}
                    onClose=${()=>{o.value=!1}} />
            `}
        </div>
    `}function Vs(e){let t=document.getElementById(Fi(e));if(!t)return;let n=typeof window.matchMedia==`function`&&window.matchMedia(`(prefers-reduced-motion: reduce)`).matches;t.scrollIntoView({block:`center`,behavior:n?`auto`:`smooth`}),t.focus({preventScroll:!0})}function Hs(){let e=k.value.filter(e=>e.type===`approval`);if(e.length===0)return null;let t=e[0],n=[...new Set(e.map(e=>e.tool).filter(Boolean))];return u`
        <div class="decision-strip" role="status">
            <span class="lamp lamp--hold" aria-hidden="true"></span>
            <span class="decision-strip-text">
                ${e.length===1?`This run is waiting for your decision on `:`This run is waiting for ${e.length} decisions: `}
                ${n.map((e,t)=>u`${t>0?`, `:``}<code>${e}</code>`)}
            </span>
            <button class="btn btn-quiet decision-strip-btn" type="button"
                    onClick=${()=>Vs(t.approvalId)}>
                Review
            </button>
        </div>
    `}var Us=a(!1),Ws=new Set;function Gs(e,t,n){return e.fromAgent?e.fromAgent===t[0]?`left`:`right`:e.type===`agent`||e.role===`assistant`?n?n===t[0]?`left`:`right`:`left`:e.type===`user`||e.role===`user`?n?n===t[0]?`right`:`left`:`right`:`center`}function Ks({msg:e,participants:t,perspectiveAgent:n}){let i=Gs(e,t,n),a=e.fromAgent||(i===`left`?t[0]:t[1])||`?`,o=l(e.text||``),c=e.type===`agent`||e.role===`assistant`,d=s(null);return r(()=>{c&&Mr(d.current)},[o,c]),u`
        <div class="dm-msg dm-msg-${i}">
            <div class="dm-msg-name-row dm-msg-name-row-${i}">
                <div class="dm-msg-name">${a}</div>
                <${Nr} ts=${e.ts} />
            </div>
            <div class="dm-msg-bubble markdown-body" ref=${d}
                 dangerouslySetInnerHTML=${{__html:o}} />
        </div>
    `}function $({text:e}){return u`
        <div class="dm-ended-banner">
            <span class="dm-ended-label">${e}</span>
        </div>
    `}function qs(e,t){if(!e)return!1;let n=e.trim();if(!n)return!1;for(let e of t||[]){if(e.tool!==`send_message`)continue;let t=e.params&&typeof e.params.message==`string`?e.params.message.trim():``;if(t&&t===n)return!0}return!1}function Js({runId:e,agentName:n,thinkingText:r,tools:i,status:a,isLive:o}){let[s,c]=t(!1),l=o&&Ne.value.get(e)||``,d=r||l,f=qs(d,i)?``:d,p=(i||[]).filter(e=>!(e.tool===`send_message`&&e.status===`done`)),m=p.length,h=(i||[]).length>0;return!o&&!h&&(!f||!f.trim())?null:u`
        <div class=${`dm-reasoning-block`+(a===`failed`?` dm-reasoning-block--failed`:``)+(o?` dm-reasoning-block--live`:``)}>
            <button class="dm-reasoning-header" type="button" aria-expanded=${s}
                    onClick=${()=>c(!s)}>
                <span class="chev dm-reasoning-toggle" aria-hidden="true"></span>
                <span class="dm-reasoning-summary">${n?`${n} worked: ${m} tool call${m===1?``:`s`}`:`Agent worked: ${m} tool call${m===1?``:`s`}`}</span>
                ${o&&u`<span class="dm-reasoning-spinner" />`}
            </button>
            ${s&&u`
                <div class="dm-reasoning-body">
                    ${f&&f.trim()&&u`
                        <pre class="dm-reasoning-thinking">${f}</pre>
                    `}
                    ${p.map(e=>u`
                        <${Di} key=${e.id} ...${e} />
                    `)}
                </div>
            `}
        </div>
    `}async function Ys(){let e=x.value;if(!(!e||Us.value)){Us.value=!0;try{await xe(e)}catch(e){console.error(`[cancel-dm] failed:`,e)}finally{Us.value=!1}}}function Xs(){let e=s(null),t=C.value;r(()=>{let t=0,r=n(()=>{k.value,cancelAnimationFrame(t),t=requestAnimationFrame(()=>{_r(e.current)})});return()=>{cancelAnimationFrame(t),r()}},[]);let i=k.value,a=We.value?We.value.name:null,o=t.length>=2?`${t[0]} and ${t[1]}`:`DM conversation`,c=!!F.value,l=!!Te.value,d=c||l,f=Us.value;return u`
        <div class="context-bar dm-view-header">
            <span class="dm-view-header-icon"><${gn} /></span>
            <span class="dm-view-header-label">${o}</span>
            <span class="tag dm-view-header-badge">Read-only</span>
        </div>
        <div class="dm-thread" ref=${e}>
            ${i.length===0&&u`
                <div class="empty-state">No messages in this conversation yet.</div>
            `}
            ${i.map(e=>{if(e.type===`dm_ended`){let t=`Conversation ended: ${e.reason||`ended`}`;return u`<${$} key=${e.id} text=${t} />`}if(e.type===`system`)return u`<${$} key=${e.id} text=${e.text} />`;if(e.type===`notification`){let t=e.metadata||{};if(t.type===`dm_ended_notification`){let n=Fe[t.reason]||t.reason||`ended`,r=t.detail?`DM with ${t.peer||`unknown`} ended: ${n} (${t.detail})`:`DM with ${t.peer||`unknown`} ended: ${n}`;return u`<${$} key=${e.id} text=${r} />`}return u`<${$} key=${e.id} text=${e.text} />`}if(e.type===`error`)return u`<div key=${e.id} class="dm-msg dm-msg-center"><div class="dm-msg-error">${e.text}</div></div>`;if(e.type===`tokens`)return null;if(e.type===`thinking`){let t=`Thinking…`;if(e.pending)t=`Sending…`;else if(e.queuedBehind>0)t=`Queued, position ${e.queuedBehind}\u2026`;else if(e.source){let n=e.source.startsWith(`peer:`)?e.source.slice(5):e.source;n&&(t=`${n} is thinking\u2026`)}return u`<div key=${e.id} class="dm-msg dm-msg-center"><div class="dm-msg-thinking">${t}</div></div>`}if(e.type===`warning`)return u`<${$} key=${e.id} text=${e.text||`Warning`} />`;if(e.type===`run_boundary`){if(!e.status||e.status===`completed`)return null;let t=e.status===`failed`?`run failed`:e.status===`cancelled`?`run cancelled`:`run ${e.status}`;return u`<${$} key=${e.id} text=${t} />`}if(e.type===`subagent_completed`){let t=`Subagent '${e.name||`subagent`}' ${e.status===`fail`?`failed`:`completed`}`;return u`<${$} key=${e.id} text=${t} />`}if(e.type===`job_completed`)return u`<${$} key=${e.id} text=${`Job '${e.jobName||`job`}' ${e.status||`completed`}`} />`;if(e.type===`context_debug`)return u`<${Ni} key=${e.id} ...${e} />`;if(e.type===`dm_reasoning`)return u`<${Js} key=${e.id} ...${e} />`;if(e.type===`tool`){if(e.tool===`send_message`&&e.status===`done`&&!e.error)return null;Ws.has(e.id)||(Ws.add(e.id),console.warn(`[DmConversationView] ungrouped DM tool rendered as a standalone sibling row — this fallback is meant to be dead post-#1076/#1154. Tool:`,e.tool,`id:`,e.id,`runId:`,e.runId));let n=Gs({type:`agent`,role:`assistant`},t,a),r=n===`left`?t[0]:t[1];return u`
                        <div key=${e.id} class="dm-msg dm-msg-${n} dm-msg-tool-row">
                            <div class="dm-msg-name">${r||`?`}</div>
                            <${Di} ...${e} />
                        </div>
                    `}if(e.type===`image`){let n=Gs(e,t,a),r=e.fromAgent||(n===`left`?t[0]:t[1])||`?`;return u`
                        <div key=${e.id} class="dm-msg dm-msg-${n}">
                            <div class="dm-msg-name-row dm-msg-name-row-${n}">
                                <div class="dm-msg-name">${r}</div>
                                <${Nr} ts=${e.ts} />
                            </div>
                            <div class="dm-msg-bubble">
                                ${e.url?u`<img src=${e.url} alt=${e.alt||``} class="dm-msg-image" />`:`[Image${e.alt?`: `+e.alt:``}]`}
                            </div>
                        </div>
                    `}return e.type===`user`||e.type===`agent`?u`<${Ks} key=${e.id} msg=${e} participants=${t} perspectiveAgent=${a} />`:null})}
        </div>
        <div class="dm-view-footer">
            ${d?u`
                    <button class="btn btn-quiet btn-danger dm-cancel-btn" type="button"
                            disabled=${f}
                            title="Stop this DM conversation"
                            aria-label="Stop conversation"
                            onClick=${Ys}>
                        <${rn} />
                        ${f?`Stopping…`:`Stop conversation`}
                    </button>
                `:u`
                    <span class="dm-view-footer-text">Two agents are talking to each other here. You can read it, not reply in it.</span>
                `}
        </div>
    `}function Zs(e){let t=new Set(e.filter(e=>e.type===`approval`).map(e=>e.runId));return t.size===0?e:e.filter(e=>!(e.type===`thinking`&&!e.pending&&!(e.queuedBehind>0)&&(!e.runId||t.has(e.runId))))}function Qs(){if(!j.value)return null;let e=Oe.value;return u`
        <div class="stream-dead-banner">
            <span class="lamp lamp--hold stream-dead-banner-icon" aria-hidden="true"></span>
            <div class="stream-dead-banner-text" role="alert" aria-live="polite">
                ${e?`Live updates stopped. What you see may be out of date.`:`Live updates lost. Reconnecting… What you see may be out of date.`}
            </div>
            <button
                type="button"
                class="stream-dead-banner-action"
                onClick=${Me}
                title=${e?`Reconnect live updates`:`Try to reconnect now`}
            >${e?`Reconnect`:`Retry now`}</button>
        </div>
    `}n(()=>{let e=We.value;document.title=e?`ALMS - ${e.name}`:`ALMS`});function $s(e){let t=[],n=0;for(;n<e.length;)if(e[n].type===`tool`){let r=[];for(;n<e.length&&e[n].type===`tool`;)r.push(e[n]),n++;r.length>1?t.push({_isToolGroup:!0,key:`tg-`+r[0].id,tools:r}):t.push(r[0])}else t.push(e[n]),n++;return t}function ec(e,t,n){return t?{Icon:hn,label:e?.agent_name?e.agent_name+` notifications`:`Notification session`}:e?.session_type===`job`?{Icon:en,label:n?n+` job session`:`Job session`}:e?.session_type===`subagent`?{Icon:_n,label:`Subagent session`}:{Icon:an,label:`Internal session`}}function tc({messagesRef:e,internalActive:t}){let n=$s(Zs(k.value));return u`
        <div id="messages" class="transcript" role="log" aria-live="polite" ref=${e}>
            ${k.value.length===0&&u`
                <div class="empty-state">
                    ${t?`Nothing has happened in this session yet.`:`Nothing here yet. Tell the agent what to do, below.`}
                </div>
            `}
            ${n.map(e=>{if(e._isToolGroup)return u`
                        <${Oi} key=${e.key} count=${e.tools.length}>
                            ${e.tools.map(e=>u`<${Di} key=${e.id} ...${e} />`)}
                        <//>
                    `;let t=e;if(t.type===`user`||t.type===`agent`)return u`<${Lr} key=${t.id} type=${t.type} text=${t.text} sealed=${t.sealed} fromAgent=${t.fromAgent} reasoning=${t.reasoning} ts=${t.ts} />`;if(t.type===`tool`)return u`<${Di} key=${t.id} ...${t} />`;if(t.type===`context_debug`)return u`<${Ni} key=${t.id} ...${t} />`;if(t.type===`approval`)return u`<${Ii} key=${t.id} ...${t} />`;if(t.type===`job_completed`)return u`<${Wi} key=${t.id} jobName=${t.jobName} status=${t.status} summary=${t.summary} ts=${t.ts} runId=${t.runId} truncated=${t.truncated} jobSessionUuid=${t.jobSessionUuid} jobSessionId=${t.jobSessionId} />`;if(t.type===`subagent_completed`)return u`<${Ji} key=${t.id}
                        name=${t.name} task=${t.task} status=${t.status}
                        toolCount=${t.toolCount} durationMs=${t.durationMs}
                        sessionId=${t.sessionId} summary=${t.summary} />`;if(t.type===`image`)return u`<${Rr} key=${t.id}
                        role=${t.role} fromAgent=${t.fromAgent} ts=${t.ts}
                        url=${t.url} alt=${t.alt} />`;if(t.type===`error`)return u`<${Vr} key=${t.id} text=${t.text} code=${t.code} />`;if(t.type===`warning`)return u`<${Hr} key=${t.id} id=${t.id} text=${t.text} code=${t.code} />`;if(t.type===`run_boundary`)return u`<${Wr} key=${t.id} status=${t.status} error=${t.error} />`;if(t.type===`system`)return u`<${Ur} key=${t.id} text=${t.text} />`;if(t.type===`dm_ended`)return u`<${Gr} key=${t.id} peer=${t.peer} reason=${t.reason} detail=${t.detail} />`;if(t.type===`notification`){let e=t.metadata||{};return e.type===`dm_ended_notification`?u`<${Gr} key=${t.id} peer=${e.peer||`unknown`} reason=${Fe[e.reason]||e.reason||`conversation ended`} detail=${e.detail} />`:u`<${Ur} key=${t.id} text=${t.text} />`}return t.type===`tokens`?u`<${Br} key=${t.id} usage=${t.usage} />`:t.type===`thinking`?u`<${zr} key=${t.id}
                        pending=${t.pending} queuedBehind=${t.queuedBehind} source=${t.source} />`:null})}
        </div>
    `}function nc(){let e=x.value;return u`
        <div class="context-bar sa-breadcrumb">
            <button class="btn btn-quiet sa-breadcrumb-btn" type="button" onClick=${()=>we()}>
                <${mn} />
                Back to parent session
            </button>
            ${F.value&&(Ae(e)?u`
                    <span class="sa-cancel-confirm-group sa-breadcrumb-cancel" role="group"
                          aria-label="Confirm cancel subagent"
                          onKeyDown=${e=>{e.key===`Escape`&&(e.preventDefault(),fe())}}>
                        <span class="sa-cancel-confirm-label">Cancel this subagent?</span>
                        <button class="sa-confirm-btn sa-confirm-yes" type="button"
                                title="Yes, cancel this subagent"
                                onClick=${()=>je(e)}>Yes</button>
                        <button class="sa-confirm-btn sa-confirm-no" type="button"
                                title="No, keep it running"
                                onClick=${()=>fe()}>No</button>
                    </span>
                `:u`
                    <button class="btn btn-quiet btn-danger sa-breadcrumb-cancel-btn sa-breadcrumb-cancel" type="button"
                            title="Cancel this subagent"
                            onClick=${()=>ye(e)}>
                        Cancel subagent
                    </button>
                `)}
        </div>
    `}function rc(){let e=s(null);r(()=>{let t=0,r=n(()=>{k.value,cancelAnimationFrame(t),t=requestAnimationFrame(()=>{_r(e.current)})});return()=>{cancelAnimationFrame(t),r()}},[]);let t=$e.value||nt.value,i=y.value,a=f.value,o=le.value,c=E.value,l=ec(c,o,ce.value),d=c?.session_type?`internal-session-`+c.session_type:``;return u`
        <main id="chat">
            <${Bs} />
            <${ks} sessionId=${x.value} onOpenSettings=${()=>Yt(`summaries`)} />
            ${t&&u`
                <div id="messages" class="transcript" role="log" aria-live="polite">
                    <div class="loading-state">
                        ${$e.value?`Loading agent…`:`Loading session…`}
                    </div>
                </div>
            `}
            ${!t&&i&&u`<${Xs} />`}
            ${!t&&!i&&u`
                ${a&&u`
                    <div class="context-bar internal-session-header ${d}">
                        <span class="internal-session-header-icon"><${l.Icon} /></span>
                        <span class="internal-session-header-label">${l.label}</span>
                        <span class="tag internal-session-header-badge">Read-only</span>
                    </div>
                `}
                ${he.value&&u`<${nc} />`}
                <${tc} messagesRef=${e} internalActive=${a} />
                <${Xi} />
                <${Ls} />
                <${Hs} />
                ${a?u`
                        <div class="internal-session-footer">
                            <span class="internal-session-footer-text">
                                Agents write this session. You can read it, not reply in it.
                            </span>
                        </div>
                    `:u`<${na} />`}
            `}
        </main>
    `}function ic(){return u`
        <header class="setup-bar">
            <h1 class="wordmark">ALMS</h1>
            <span class="lamp lamp--${cr(H.value,j.value)}" aria-hidden="true"></span>
            <!-- Not a live region while the stream-dead banner is up: the
                 banner announces it, once. See Sidebar. -->
            <span id="status" role=${j.value?void 0:`status`}>${lr(H.value,j.value,Oe.value)}</span>
            ${et.value&&u`
                <button class="retry-btn" type="button" onClick=${tt}>Retry</button>
            `}
            <span class="setup-bar-spacer"></span>
            <button class="icon-btn" type="button"
                    aria-label=${q.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                    title=${q.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                    onClick=${ar}>
                ${q.value===`dark`?u`<${cn} />`:u`<${ln} />`}
            </button>
            <button class="btn btn-quiet settings-btn" type="button" onClick=${Yt}>
                <${an} />
                Settings
            </button>
        </header>
    `}function ac(){return u`
        <${Qs} />
        ${P.value.length>0?u`
                <${pr} />
                <div id="main">
                    <${fr} />
                    <${rc} />
                    <${us} />
                </div>`:u`
                <${ic} />
                <${Fs} />`}
        <${Os} open=${qt.value} section=${Jt.value} onClose=${Xt} />
    `}c(u`<${ac} />`,document.getElementById(`app`));function oc(){et.value=!1,H.value=`connecting...`,Bt().then(()=>{H.value=`connected`}).catch(()=>{H.value=`offline`,et.value=!0})}rt(oc),Pe(),oc();export{Vt as a,Bt as i,Qi as n,Lt as o,Zi as r,Ut as s,na as t};