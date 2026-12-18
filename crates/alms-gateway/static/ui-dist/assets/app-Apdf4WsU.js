import{a as e,c as t,i as n,l as r,n as i,o as a,r as o,s,u as c}from"./index-DGXSxeVx.js";import{n as l,t as u}from"./deps-Dz3jzzAu.js";import{A as d,C as f,D as p,E as m,M as h,N as g,O as _,P as v,S as y,T as b,_ as x,a as S,b as C,c as w,d as T,f as E,g as D,h as O,i as ee,j as k,l as te,m as ne,o as re,p as A,r as ie,s as ae,t as oe,u as se,v as ce,w as le,x as ue,y as de}from"./pending-messages-D7zu5HrV.js";import{A as fe,B as pe,C as me,D as he,E as ge,F as _e,I as ve,M as ye,N as be,P as xe,R as Se,S as Ce,T as we,_ as Te,a as Ee,c as De,d as j,f as Oe,h as ke,j as Ae,k as je,l as Me,n as Ne,o as Pe,p as Fe,r as Ie,s as Le,t as Re,u as ze,v as Be,w as Ve,x as He}from"./use-session-stream-BWJos02M.js";import{t as M}from"./entity-state-Dvifu_4n.js";import{a as Ue,n as N,r as P,t as We}from"./agents-C_BQJkPv.js";import{activeRunId as F,clearRuns as Ge,replaceRuns as Ke,runListGeneration as qe,selectedRunId as Je}from"./runs-D_Q0PvRo.js";import{a as Ye,i as Xe,o as Ze,r as Qe}from"./chat-actions-uXEv39RD.js";import{agentSwitchLoading as $e,bootRetryAvailable as et,runBoot as tt,sessionSwitchLoading as nt,setRunBoot as rt}from"./loading-D-nkitdy.js";import{n as it,t as at}from"./select-generation-DvILpFQd.js";import{n as ot,o as st,r as ct,t as lt}from"./runs-Df6wso_i.js";import{a as ut,i as dt,r as ft,t as pt}from"./load-session-DAkiObCW.js";var mt=()=>k(`/settings`),ht=e=>h(`/settings`,e),I=a({});async function gt(){try{return I.value=await mt(),!0}catch(e){return console.error(`[settings] refresh failed:`,e),!1}}var L=a(null),R=a(null),z=null,_t=null,B=0,vt=null,V=null,yt=null;function bt(e,t){let n=t&&t.streamEpoch!=null?String(t.streamEpoch):null;if(Ct(),t&&(t.retry||t.manual)||Ee(`agent-events`),!e)return;yt!==null&&(clearTimeout(yt),yt=null);let r=localStorage.getItem(`alms_auth_token`),i=new URLSearchParams;r&&i.set(`token`,r),t&&t.lastEventId!=null&&i.set(`last_event_id`,String(t.lastEventId)),n&&i.set(`stream_epoch`,n);let a=i.toString(),o=`/events/session-activity${a?`?`+a:``}`,s=new EventSource(o);z=s,_t=e,t&&t.retry||(B=0),vt=t&&t.lastEventId!=null?t.lastEventId:null,V=n;let c=!1,l=!1,u=!1,d=!1,f=null,p=null,m=0,h=!1,g=(e,t,n)=>te(e,t,n,V),_=async(e,t=V)=>{let n=Number.isSafeInteger(e)?e:null,r=t;if(u){d=!0,p===r?n!=null&&(f=f==null?n:Math.max(f,n)):(p=r,f=n);return}if(s!==z)return;u=!0;let i=se(n,r),a=null;try{a=await pe(null,{includeDms:!0})}catch(e){console.error(`[agent-events] activity reconciliation failed:`,e)}if(s!==z){w(i);return}a?E(i,a.sessions||[])?m=0:(d=!0,f=n,p=r):w(i),u=!1;let o=d,c=f,l=p;if(d=!1,f=null,p=null,o&&s===z){_(c,l);return}if(!a&&s===z){m++;let e=Math.min(1e3*2**(m-1),3e4);s._reconciliationRetryTimer=setTimeout(()=>{s._reconciliationRetryTimer=null,s===z&&_(null)},e)}};s.addEventListener(`open`,()=>{if(s!==z)return;let e=c||!!(t&&t.reconcileOnOpen);c=!0,l=!0,B=0,Ee(`agent-events`),e&&_(null)});let v=async(t,n)=>{if(!(h||s!==z)){h=!0,s.close(),console.error(`[agent-events] rejected live event; reconciling:`,n);try{let n=await pe(null,{includeDms:!0});if(s!==z)return;ne(n.sessions||[],t,V),z=null,bt(e,{lastEventId:t,streamEpoch:V,reconcileOnOpen:!0})}catch(e){console.error(`[agent-events] contract reconciliation failed:`,e),Le(`agent-events`)}}},y=(e,t)=>s.addEventListener(e,n=>{if(s!==z)return;let r=n.lastEventId,i=r&&/^\d+$/.test(r)?Number(r):null;try{let a=globalThis.__almsContracts;if(!a)throw Error(`Frontend contract bridge is not installed`);t({data:a.parseSseJsonPayload(e,n.data),lastEventId:n.lastEventId}),i!=null&&(vt=r)}catch(t){i==null?(console.error(`[agent-events]`,e,`handler failed:`,t),s.close(),Le(`agent-events`)):v(i,t)}});y(`session_activity_started`,e=>{let t=e.data,n=/^\d+$/.test(e.lastEventId)?Number(e.lastEventId):null;g(`session_activity_started`,t,n)}),y(`session_activity_ended`,e=>{let t=e.data,n=/^\d+$/.test(e.lastEventId)?Number(e.lastEventId):null;g(`session_activity_ended`,t,n)}),y(`stream_state`,e=>{let t=e.data,n=!!(V&&t.stream_epoch&&V!==t.stream_epoch);if(t.stream_epoch&&(V=t.stream_epoch),t.requires_reconciliation||n){let e=Number.isSafeInteger(t.newest)?t.newest:null;_(e)}}),s.onerror=()=>{if(s!==z)return;let t=l;if(l=!1,t&&s.readyState!==EventSource.CLOSED)return;s.close(),B++,B>=4&&(B===4&&console.warn(`[agent-events] still unreachable after`,B,`attempts for agent`,e,`— retrying in the background`),De(`agent-events`));let n=Math.min(2e3*2**(B-1),3e4),r=e,i=vt,a=V;yt=setTimeout(()=>{yt=null,_t===r&&bt(r,{lastEventId:i,streamEpoch:a,reconcileOnOpen:!0,retry:!0})},n)}}function xt(){if(B=0,z&&z.readyState===EventSource.OPEN)return;let e=_t;e?bt(e,{lastEventId:vt,streamEpoch:V,reconcileOnOpen:!0,manual:!0}):Ee(`agent-events`)}ze(xt);function St(){Ct(),Ee(`agent-events`)}function Ct(){z&&=(z._reconciliationRetryTimer!=null&&(clearTimeout(z._reconciliationRetryTimer),z._reconciliationRetryTimer=null),z.close(),null),_t=null,vt=null,V=null,yt!==null&&(clearTimeout(yt),yt=null)}function wt(e,t){return!t||typeof t!=`string`?e??null:t===e?null:t}function Tt(e){return!e||typeof e!=`string`?null:e}function Et(e,t){return!t||typeof t!=`string`||!e||typeof e!=`string`?!1:e===t}function Dt(e){let t=new Map;if(!Array.isArray(e))return t;for(let n of e){if(!n||typeof n.agent_id!=`string`||!n.agent_id)continue;let e=t.get(n.agent_id);e?e.push(n):t.set(n.agent_id,[n])}return t}function Ot(e,t){if(!e||!t||typeof t!=`string`)return!1;if(e.session_type===`notification`)return ft(e.agent_name,t);if(e.session_type===`dm`){let n=e.participants;return Array.isArray(n)&&n.some(e=>ft(e,t))}return!1}function kt(e,t){if(!Array.isArray(e))return[];let n=e.map((e,n)=>({s:e,idx:n,owned:+!Ot(e,t)}));return n.sort((e,t)=>e.owned-t.owned||e.idx-t.idx),n.map(e=>e.s)}function At(e){return Array.isArray(e)?e.filter(e=>e&&e.session_type!==`notification`&&e.session_type!==`job`&&e.session_type!==`subagent`):[]}function jt(e){return Array.isArray(e)?e.filter(e=>e&&e.session_type===`job`):[]}function Mt(e){return Array.isArray(e)?e.filter(e=>e&&e.session_type===`subagent`):[]}function Nt(e){return!!e&&e.session_type!==`subagent`}var Pt=`alms_active_agent`,H=0;function Ft(e){return`alms_active_session_${e}`}function It(e,t){e&&t&&localStorage.setItem(Ft(e),t)}function Lt(e,t,n){if(n){let e=t.find(e=>e.id===n);if(e)return e}let r=localStorage.getItem(Ft(e));if(r){let e=t.find(e=>e.id===r);if(e)return e}return t[0]||null}async function Rt(e,t){let n=localStorage.getItem(Ft(e));if(!n||t.some(e=>e.id===n))return null;try{return await Se(n),n}catch(t){return t&&t.status===404&&localStorage.removeItem(Ft(e)),null}}async function zt(){try{let e=await mt();I.value=e,Ue(e.agents||[]);let t=localStorage.getItem(Pt),n=P.value.find(e=>e.is_default),r=P.value[0],i=P.value.find(e=>e.id===t)||n||r;i&&(N.value=i.id,ue.value=Tt(i.id),localStorage.setItem(Pt,i.id),await Vt(i.id))}catch(e){throw console.error(`[boot] failed:`,e),e}}async function Bt(){try{return(await pe(null,{includeDms:!0})).sessions||[]}catch(e){return console.error(`[fetchCrossAgentSurfaces] failed:`,e),[]}}async function Vt(e,t){let n=++H,r=!1;try{let[i,a]=await Promise.all([pe(e,{includeDms:!1}),Bt()]);if(n!==H)return;let o=At(i.sessions||[]);m(o,a),ne([...o,...a]),bt(e),r=!0;let s=t?null:await Rt(e,o);if(n!==H)return;if(s)x.value=s,It(e,s),await pt(s,{isStale:()=>n!==H,logPrefix:`loadAgentSessions:hidden`});else if(o.length>0){let r=Lt(e,o,t);x.value=r.id,It(e,r.id),await pt(r.id,{isStale:()=>n!==H,logPrefix:`loadAgentSessions`})}else{let t=await _e(e,`web-chat-`+Date.now());if(n!==H)return;let[r,i]=await Promise.all([pe(e,{includeDms:!1}),Bt()]);if(n!==H)return;m(At(r.sessions||[]),i),x.value=t.session_id,Ye([],t.session_id),Ke(t.session_id,[]),Ie(t.session_id)}}catch(t){if(n!==H)return;console.error(`[loadAgentSessions] failed:`,t),r||bt(e,{reconcileOnOpen:!0})}}async function Ht(e,t){if(!P.value.find(t=>t.id===e))return;Re(),St(),at(),N.value=e,ue.value=Tt(e),localStorage.setItem(Pt,e),$e.value=!0,x.value=null,Je.value=null,p(),Ye([]),A.value=[],L.value=null,R.value=null,Ve();let n=Vt(e,t&&t.targetSessionId),r=H;try{await n}finally{r===H&&($e.value=!1)}}var Ut=a(!1);function Wt(){Ut.value=!Ut.value}function Gt(){Ut.value=!1}var Kt=a(!1),qt=a(`keys`);function Jt(e){qt.value=typeof e==`string`?e:`keys`,Kt.value=!0}function Yt(){Kt.value=!1}var U=a(`connecting...`),W=(e,t=16)=>u`<svg class="icon" width=${t} height=${t} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${e}</svg>`,Xt=()=>W(u`<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>`),Zt=()=>W(u`<circle cx="6" cy="5.5" r="2.25"/><path d="M2 13c0-2.2 1.8-3.5 4-3.5s4 1.3 4 3.5"/><path d="M10.5 3.6a2.25 2.25 0 010 3.8M12 9.8c1.2.5 2 1.6 2 3.2"/>`),Qt=()=>W(u`<path d="M2 4.5a1 1 0 011-1h3l1.5 1.5H13a1 1 0 011 1v6a1 1 0 01-1 1H3a1 1 0 01-1-1z"/>`),$t=()=>W(u`<rect x="2.5" y="3.5" width="11" height="10" rx="1"/><path d="M5.5 2v3M10.5 2v3M2.5 7h11"/>`),en=()=>W(u`<path d="M4 4l8 8M12 4l-8 8"/>`),tn=()=>W(u`<path d="M8 13V3M8 3L4 7M8 3l4 4"/>`),nn=()=>W(u`<rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="currentColor"/>`),rn=()=>W(u`<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2"/>`),an=()=>W(u`<path d="M8 3.5v9M3.5 8h9"/>`),on=()=>W(u`<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>`),sn=()=>W(u`<circle cx="8" cy="8" r="2.75"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/>`),cn=()=>W(u`<path d="M13 9.5A5.5 5.5 0 016.5 3 5.5 5.5 0 1013 9.5z"/>`),ln=()=>W(u`<path d="M2.5 4h7M2.5 8h11M2.5 12h5"/><circle cx="12" cy="4" r="1.25"/><circle cx="10" cy="12" r="1.25"/>`),un=()=>W(u`<path d="M1.5 8.5h3l1.5-4 3 7.5 1.5-3.5h4"/>`),dn=()=>W(u`<path d="M4 2.5h6l2.5 2.5v8.5H4z"/><path d="M6.25 8.5l1.25 1.25 2.25-2.5"/>`),fn=()=>W(u`<path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6"/><circle cx="10" cy="5" r="1.5"/><circle cx="6" cy="11" r="1.5"/>`),pn=()=>W(u`<path d="M13 8H3M3 8l4-4M3 8l4 4"/>`),mn=()=>W(u`<path d="M4 11V7.5a4 4 0 018 0V11l1 1.5H3z"/><path d="M6.75 14h2.5"/>`),hn=()=>W(u`<path d="M2.5 5.5h10M12.5 5.5l-2.5-2.5M13.5 10.5h-10M3.5 10.5l2.5 2.5"/>`),gn=()=>W(u`<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="6" r="1.5"/><path d="M4.5 5v6M4.5 9.5c0-2 7-1 7-2"/>`),_n=()=>W(u`<path d="M14 2L2 7l4.5 2L9 14z"/><path d="M6.5 9L14 2"/>`),vn=()=>W(u`<path d="M13 8a5 5 0 11-1.5-3.6"/><path d="M13 3v2.5h-2.5"/>`);async function G(t,n){if(!t||t===x.value)return;Gt();let r=_.value.find(e=>e.id===t)||de.value.find(e=>e.id===t);if(r&&r.session_type!==`dm`&&r.session_type!==`notification`&&r.session_type!==`job`&&r.agent_id&&N.value&&r.agent_id!==N.value&&P.value.some(e=>e.id===r.agent_id)){await Ht(r.agent_id,{targetSessionId:t});return}let i=at();Re(),e(()=>{x.value=t,Ge(),Je.value=null,Ye([],t),A.value=[],R.value=null,Ve(),he.value=null,nt.value=!0}),It(N.value,t);try{await pt(t,{isStale:()=>i!==it,logPrefix:n&&n.logPrefix||`navigateToSession`})}finally{i===it&&(nt.value=!1)}}var yn=`alms.composer.draft.`,bn=`alms.composer.queue.`,xn=64*1024,Sn=50,Cn=256*1024;function wn(){try{return typeof window<`u`&&!!window.localStorage}catch{return!1}}function Tn(e){return yn+e}function En(e){return bn+e}function Dn(e){if(!e||!wn())return``;try{let t=localStorage.getItem(Tn(e));return typeof t==`string`?t:``}catch{return``}}function On(e,t){if(!(!e||!wn())){if(!t){try{localStorage.removeItem(Tn(e))}catch{}return}try{localStorage.setItem(Tn(e),t)}catch{try{let n=t.length>xn?t.slice(0,xn):t;localStorage.setItem(Tn(e),n),n.length<t.length&&console.warn(`[composer-storage] draft truncated from %d to %d chars on save (storage quota)`,t.length,n.length)}catch{console.warn(`[composer-storage] draft not persisted (storage rejected both full and truncated writes); in-memory textarea is still authoritative`)}}}}function kn(e){if(!(!e||!wn()))try{localStorage.removeItem(Tn(e))}catch{}}function An(e){if(!e||!wn())return[];try{let t=localStorage.getItem(En(e));if(!t)return[];let n=JSON.parse(t);return Array.isArray(n)?n.slice(0,Sn).filter(e=>e&&typeof e.text==`string`).map(e=>({text:e.text})):[]}catch{return[]}}function jn(e,t){if(!(!e||!wn()))try{if(!Array.isArray(t)||t.length===0){localStorage.removeItem(En(e));return}let n=t.slice(0,Sn).map(e=>({text:e.text})),r=JSON.stringify(n);for(;r.length>Cn&&n.length>0;)n=n.slice(0,-1),r=JSON.stringify(n);if(n.length===0){localStorage.removeItem(En(e));return}localStorage.setItem(En(e),r)}catch{}}function Mn(e){if(!(!e||!wn()))try{localStorage.removeItem(En(e))}catch{}}function Nn(e){kn(e),Mn(e)}function Pn(e,t,n){return!n||!Array.isArray(e)||e[0]!==t?e:e.slice(1)}function Fn({restoredQueue:e,activeRunId:t,activeAgentId:n}){return!Array.isArray(e)||e.length===0?{drain:!1,head:null,remaining:[]}:t||!n?{drain:!1,head:null,remaining:e}:{drain:!0,head:e[0],remaining:e.slice(1)}}var In={chat:{Icon:Xt,cls:``,label:`Chat session`},dm:{Icon:hn,cls:`dm`,label:`DM conversation`},notification:{Icon:mn,cls:`notification`,label:`Notification session`},job:{Icon:$t,cls:`job`,label:`Job session`},subagent:{Icon:gn,cls:`subagent`,label:`Subagent session`},telegram:{Icon:_n,cls:`telegram`,label:`Telegram session`}};function Ln(e){return In[e.session_type]||In.chat}function Rn(e,t,n,r){if(e===t&&n)return!0;let i=r[e];return!!(i&&!i.finished)}function zn(e){return G(e,{logPrefix:`selectSession`})}async function Bn(){if(N.value){Re(),at();try{let t=`web-chat-`+Date.now(),n=await _e(N.value,t),[r,i]=await Promise.all([pe(N.value,{includeDms:!0}),Bt()]);e(()=>{m(r.sessions||[],i),x.value=n.session_id,It(N.value,n.session_id),Je.value=null,Ye([],n.session_id),A.value=[],Ke(n.session_id,[]),R.value=null,Ve()}),Ie(n.session_id)}catch(e){console.error(`[newSession] failed:`,e)}}}function Vn(e){let t=e.participants;return Array.isArray(t)&&t.length>=2?t.join(` and `):e.context_id||e.id.slice(0,8)}function Hn(e){return e.agent_name?`notifications`:e.context_id||e.id.slice(0,8)}function Un(e){let t=e.context_id||``;return t.startsWith(`job_`)&&t.length>4?`job `+t.slice(4,12):t||e.id.slice(0,8)}function Wn(e){return e.agent_name?`subagent`:e.context_id||e.id.slice(0,8)}function Gn(e){return e.session_type===`dm`?Vn(e):e.session_type===`notification`?Hn(e):e.session_type===`job`?Un(e):e.session_type===`subagent`?Wn(e):e.context_id||e.id.slice(0,8)}function Kn(e){if(e.session_type===`notification`&&e.agent_name)return e.agent_name;if(e.session_type===`job`&&e.agent_id){let t=P.value.find(t=>t.id===e.agent_id);return t?t.name:null}if(e.session_type===`subagent`&&e.parent_agent_id){let t=P.value.find(t=>t.id===e.parent_agent_id);return t?t.name:null}return null}function qn(e,t){return e.session_type===`subagent`?`Invoked by `+t:`Owned by `+t}function Jn({session:t,activeAgentName:n}){let r=i(!1),a=i(null),o=x.value,s=t.id===o,c=Rn(t.id,o,F.value,T.value),l=Ln(t),d=l.cls?` session-item-`+l.cls:``,f=e=>{e.stopPropagation(),r.value=!0,a.value=setTimeout(()=>{r.value=!1},3e3)},p=async n=>{n.stopPropagation(),a.value&&=(clearTimeout(a.value),null),r.value=!1;try{await ve(t.id),Nn(t.id),Qe(t.id),Ge(t.id),t.id===x.value&&(Re(),e(()=>{x.value=null,Je.value=null,R.value=null,Ve(),A.value=[]}));let[n,r]=await Promise.all([pe(N.value,{includeDms:!0}),Bt()]);m(n.sessions||[],r)}catch(e){console.error(`[deleteSession] failed:`,e)}},h=e=>{e.stopPropagation(),a.value&&=(clearTimeout(a.value),null),r.value=!1},g=Gn(t),_=t.session_type===`chat`?``:`
Type: `+t.session_type,v=Kn(t);return u`
        <div class="session-item${d}${Ot(t,n)?` session-item-active-agent`:``} ${s?`active`:``} ${c?`has-run`:``}"
             role="option"
             aria-selected=${s}
             tabindex="0"
             title=${`ID: `+t.id+`
Context: `+t.context_id+_}
             onClick=${()=>zn(t.id)}
             onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),zn(t.id))}}>
            <span class="session-type-icon session-type-icon-${l.cls||`default`}" title=${l.label}><${l.Icon} /></span>
            <span class="session-label">${g}</span>
            ${c&&u`<span class="lamp lamp--busy session-run-lamp" role="img" aria-label="Run in progress"></span>`}
            ${v&&u`<span class="session-agent-attribution" title=${qn(t,v)}>${v}</span>`}
            ${Nt(t)&&(r.value?u`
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
                            onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),f(e))}}><${en} /></button>
                `)}
        </div>
    `}function Yn({label:e,cls:t,id:n}){return u`
        <div class="session-section-divider ${t||``}" role="presentation" id=${n}>
            <span class="session-section-divider-label">${e}</span>
        </div>
    `}function Xn({expanded:e,count:t,headerId:n}){let r=e=>{e.stopPropagation(),b.value=!b.value};return u`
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
    `}function Zn(e){let t=wt(ue.value,e);ue.value=t,t&&t!==N.value&&Ht(t)}function Qn({agent:e,expanded:t,sessionCount:n,isActive:r,headerId:i}){let a=t=>{t.stopPropagation(),Zn(e.id)},o=t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),Zn(e.id))},s=r?t?`Collapse sessions`:`Expand sessions`:`Switch to `+e.name;return u`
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
    `}function $n(e){let t=new Set,n=[];for(let r of e){if(r.session_type!==`dm`||!Array.isArray(r.participants)||r.participants.length<2)continue;let e=r.context_id||r.id;t.has(e)||(t.add(e),n.push(r))}return n}function er(){let e=_.value,t=de.value,n=P.value,r=N.value,i=ue.value,a=We.value?We.value.name:null,o=Dt(e.filter(e=>e.session_type!==`dm`&&e.session_type!==`notification`&&e.session_type!==`job`&&e.session_type!==`subagent`&&e.session_type!==`episodic`)),s=Dt(Mt(t)),c=Dt(t.filter(e=>e.session_type!==`dm`&&e.session_type!==`notification`&&e.session_type!==`job`)),l=kt($n(t),a),d=kt(t.filter(e=>e.session_type===`notification`),a),f=jt(t),p=b.value;return u`
        <div class="sidebar-section">
            <div id="session-list" role="listbox" aria-label="Sessions">
                ${(!n||n.length===0)&&l.length===0&&d.length===0&&f.length===0?u`<div class="empty-state">No sessions</div>`:null}
                ${n.map(e=>{let t=Et(i,e.id),n=e.id===r,l=[...o.get(e.id)||[],...s.get(e.id)||[]],d=n?l.length:(c.get(e.id)||[]).length,f=`agent-group-header-`+e.id;return u`
                        <div class="agent-group" key=${e.id}>
                            <${Qn}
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
                                            <${Jn} key=${e.id} session=${e} activeAgentName=${a} />
                                        `)}
                                </div>
                            </div>
                        </div>
                    `})}
                ${l.length>0&&u`
                    <${Yn} label="Direct messages"
                                       cls="session-divider-dm"
                                       id="session-section-dms" />
                    <div role="group" aria-labelledby="session-section-dms">
                        ${l.map(e=>u`
                            <${Jn} key=${e.id} session=${e} activeAgentName=${a} />
                        `)}
                    </div>
                `}
                ${d.length>0&&u`
                    <${Yn} label="Notifications"
                                       cls="session-divider-notification"
                                       id="session-section-notifications" />
                    <div role="group" aria-labelledby="session-section-notifications">
                        ${d.map(e=>u`
                            <${Jn} key=${e.id} session=${e} activeAgentName=${a} />
                        `)}
                    </div>
                `}
                ${f.length>0&&u`
                    <${Xn} expanded=${p}
                                          count=${f.length}
                                          headerId="session-section-jobs" />
                    <div class="agent-group-body"
                         role="group"
                         aria-labelledby="session-section-jobs"
                         data-expanded=${p}>
                        <div class="agent-group-sessions">
                            ${f.map(e=>u`
                                <${Jn} key=${e.id} session=${e} activeAgentName=${a} />
                            `)}
                        </div>
                    </div>
                `}
            </div>
            <button id="new-session-btn" class="btn btn-quiet" type="button" onClick=${Bn}>
                <${an} />
                New session
            </button>
        </div>
    `}var K=a(null),q=a(`agents`);function tr(e){K.value===e?K.value=null:(K.value=e,q.value=e)}var nr=`alms_theme`;function rr(){let e=localStorage.getItem(nr);return e===`dark`||e===`light`?e:typeof window<`u`&&typeof window.matchMedia==`function`&&window.matchMedia(`(prefers-color-scheme: light)`).matches?`light`:`dark`}var J=a(rr());function ir(){let e=J.value===`dark`?`light`:`dark`;J.value=e,localStorage.setItem(nr,e),document.documentElement.setAttribute(`data-theme`,e)}document.documentElement.setAttribute(`data-theme`,J.value);var ar=o(()=>I.value.posture||`guarded`),or={guarded:`Server default posture: runs you start ask for approval before any tool call that is not auto-approved`,autonomous:`Server default posture: tool calls run without asking for approval`,full_control:`Server default posture: tool calls run without asking for approval`};function sr(e,t=!1){return e===`connected`&&t?`hold`:e===`connected`?`ok`:e===`running`?`busy`:e===`error`||e===`offline`?`fail`:`idle`}function cr(e,t=!1,n=!1){return e===`connected`&&t?n?`Live updates stopped`:`Reconnecting…`:e===`connected`?`Connected`:e===`offline`?`Gateway unreachable`:e===`connecting...`?`Connecting`:e}function lr(e){let t=Ut.value;tr(e),Gt(),t&&requestAnimationFrame(()=>{let t=document.getElementById(`panel-tab-`+e)||document.querySelector(`.topbar [aria-controls="sidebar"]`);t&&t.focus({preventScroll:!0})})}function ur(e){if(e.key!==`Escape`)return;e.stopPropagation(),Gt();let t=document.querySelector(`.topbar [aria-controls="sidebar"]`);t&&t.focus({preventScroll:!0})}function dr(){let e=ar.value,t=Ut.value,n=K.value;return u`
        ${t&&u`<div class="sidebar-backdrop" onClick=${Gt}></div>`}
        <aside id="sidebar" class=${t?`sidebar-open`:``} aria-label="Sessions and system"
               onKeyDown=${t?ur:void 0}>
            <div class="side-head">
                <h1 class="wordmark">ALMS</h1>
                <span id="posture-badge" class="tag posture-${e}"
                      title=${or[e]||`Server default posture`}>${e}</span>
                <button class="icon-btn side-theme" type="button"
                        title=${J.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                        aria-label=${J.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                        onClick=${ir}>
                    ${J.value===`dark`?u`<${sn} />`:u`<${cn} />`}
                </button>
                <button class="icon-btn side-close" type="button" aria-label="Close sessions"
                        onClick=${Gt}><${en} /></button>
            </div>
            <div class="side-status">
                <span class="lamp lamp--${sr(U.value,j.value)}" aria-hidden="true"></span>
                <!-- While the streams are down the stream-dead banner
                     (role="alert") is what announces it. This line shows the
                     same words for sighted readers but drops its
                     role="status" for that time, so a screen reader hears
                     the event once, not twice. SetupBar in app.js does the
                     same. -->
                <span id="status" role=${j.value?void 0:`status`}>${cr(U.value,j.value,Oe.value)}</span>
                ${et.value&&u`
                    <button class="retry-btn" type="button" onClick=${tt}>Retry</button>
                `}
            </div>

            <${er} />

            <nav class="side-nav" aria-label="System">
                <button class="side-nav-btn ${n===`agents`?`active`:``}" type="button"
                        aria-pressed=${n===`agents`}
                        data-opens-view="agents"
                        onClick=${()=>lr(`agents`)}>
                    <${Zt} /><span>Agents</span>
                </button>
                <button class="side-nav-btn ${n===`jobs`?`active`:``}" type="button"
                        aria-pressed=${n===`jobs`}
                        data-opens-view="jobs"
                        onClick=${()=>lr(`jobs`)}>
                    <${$t} /><span>Jobs</span>
                </button>
                <button class="side-nav-btn settings-btn" type="button"
                        onClick=${Jt}>
                    <${rn} /><span>Settings</span>
                </button>
            </nav>
        </aside>
    `}function fr(){let e=We.value,t=Ut.value,n=D.value,r=n&&e&&n.agent_id===e.id&&(n.session_type===`chat`||n.session_type===`telegram`);return u`
        <header class="topbar">
            <button class="icon-btn" type="button"
                    aria-label=${t?`Close sessions`:`Open sessions`}
                    aria-expanded=${t}
                    aria-controls="sidebar"
                    onClick=${Wt}>
                ${t?u`<${en} />`:u`<${on} />`}
            </button>
            <span class="topbar-title">
                ${e?e.name:`ALMS`}
                ${r&&u`<span class="topbar-session">${Gn(n)}</span>`}
            </span>
            <span class="lamp lamp--${sr(U.value,j.value)}" aria-hidden="true"></span>
            <span class="topbar-status">${cr(U.value,j.value,Oe.value)}</span>
        </header>
    `}function pr(e){return e?new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}):``}function mr(e){if(!e)return``;let t=new Date(e),n=new Date;return t.toDateString()===n.toDateString()?pr(e):t.toLocaleDateString([],{month:`short`,day:`numeric`})}function hr(e){if(!e)return``;let t=new Date(e);if(isNaN(t.getTime()))return``;let n=new Date,r=t.toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`});return t.toDateString()===n.toDateString()?r:`${t.toLocaleDateString([],{month:`short`,day:`numeric`})} ${r}`}function gr(e){e&&(e.scrollTop=e.scrollHeight)}function _r(e){if(!e)return``;let t=``;if(typeof e.querySelector==`function`){let n=e.querySelector(`code`);n&&typeof n.textContent==`string`&&(t=n.textContent)}return!t&&typeof e.textContent==`string`&&(t=e.textContent),t?(t.endsWith(`\r
`)?t=t.slice(0,-2):t.endsWith(`
`)&&(t=t.slice(0,-1)),t):``}function vr(){return!!(typeof navigator<`u`&&navigator.clipboard&&typeof navigator.clipboard.writeText==`function`)}var yr=`cb-copy-decorated`,br=`code-block-wrapper`,xr=`code-block-copy`,Sr=`code-block-copy--copied`,Cr=`alms-code-copy-live`;function wr(){if(typeof document>`u`)return null;let e=document.getElementById(Cr);return e||(e=document.createElement(`div`),e.id=Cr,e.setAttribute(`aria-live`,`polite`),e.setAttribute(`role`,`status`),e.style.position=`absolute`,e.style.width=`1px`,e.style.height=`1px`,e.style.padding=`0`,e.style.margin=`-1px`,e.style.overflow=`hidden`,e.style.clip=`rect(0, 0, 0, 0)`,e.style.whiteSpace=`nowrap`,e.style.border=`0`,document.body.appendChild(e),e)}function Tr(){let e=wr();e&&(e.textContent=``,setTimeout(()=>{e.textContent=`Copied to clipboard`},50))}function Er(){return[`<svg width="14" height="14" viewBox="0 0 20 20" fill="none" `,`stroke="currentColor" stroke-width="1.5" stroke-linecap="round" `,`stroke-linejoin="round" aria-hidden="true">`,`<rect x="7" y="7" width="10" height="10" rx="1.5"/>`,`<path d="M5 13H4a1 1 0 01-1-1V4a1 1 0 011-1h8a1 1 0 011 1v1"/>`,`</svg>`].join(``)}function Dr(){return[`<svg width="14" height="14" viewBox="0 0 20 20" fill="none" `,`stroke="currentColor" stroke-width="2" stroke-linecap="round" `,`stroke-linejoin="round" aria-hidden="true">`,`<path d="M4 10l4 4 8-8"/>`,`</svg>`].join(``)}function Or(e){if(typeof document>`u`)return!1;let t=document.createElement(`textarea`);t.value=e,t.style.position=`fixed`,t.style.top=`-9999px`,t.style.left=`-9999px`,t.setAttribute(`readonly`,``),t.setAttribute(`aria-hidden`,`true`),document.body.appendChild(t);let n=!1;try{t.select(),t.setSelectionRange(0,e.length),n=document.execCommand&&document.execCommand(`copy`)}catch{n=!1}return document.body.removeChild(t),!!n}function kr(e){e&&(e._copyRevertTimer&&=(clearTimeout(e._copyRevertTimer),null),e.classList.add(Sr),e.innerHTML=Dr(),e.setAttribute(`aria-label`,`Copied`),e.title=`Copied`,Tr(),e._copyRevertTimer=setTimeout(()=>{e.classList.remove(Sr),e.innerHTML=Er(),e.setAttribute(`aria-label`,`Copy code`),e.title=`Copy code`,e._copyRevertTimer=null},1500))}function Ar(e,t,n){e.preventDefault(),e.stopPropagation();let r=_r(t);if(r){if(vr()){navigator.clipboard.writeText(r).then(()=>kr(n),()=>{Or(r)&&kr(n)});return}Or(r)&&kr(n)}}function jr(e,t=`pre`){if(!e||typeof e.querySelectorAll!=`function`)return;let n=e.querySelectorAll(`.${br}`);for(let e=0;e<n.length;e++){let t=n[e];if(!t.parentNode)continue;let r=t.querySelector(`pre`);if(!r){t.parentNode.removeChild(t);continue}if(!r.classList.contains(yr)){let e=t.parentNode,n=Array.from(t.childNodes);for(let r=0;r<n.length;r++){let i=n[r];i.nodeType===1&&i.classList&&i.classList.contains(xr)||e.insertBefore(i,t)}e.removeChild(t)}}let r=e.querySelectorAll(t);for(let e=0;e<r.length;e++){let t=r[e];if(t.classList.contains(yr))continue;let n=t.parentNode;if(!n)continue;if(n.classList&&n.classList.contains(br)){if(!n.querySelector(`.${xr}`)){let e=document.createElement(`button`);e.type=`button`,e.className=xr,e.setAttribute(`aria-label`,`Copy code`),e.title=`Copy code`,e.innerHTML=Er(),e.addEventListener(`click`,n=>Ar(n,t,e)),n.appendChild(e)}t.classList.add(yr);continue}if(!((t.textContent||``).trim().length>0)){t.classList.add(yr);continue}let i=document.createElement(`div`);i.className=br,n.insertBefore(i,t),i.appendChild(t);let a=document.createElement(`button`);a.type=`button`,a.className=xr,a.setAttribute(`aria-label`,`Copy code`),a.title=`Copy code`,a.innerHTML=Er(),a.addEventListener(`click`,e=>Ar(e,t,a)),i.appendChild(a),t.classList.add(yr)}}function Mr({ts:e}){if(!e)return null;let t=hr(e);return t?u`<span class="msg-timestamp" title=${e}>${t}</span>`:null}function Nr({text:e,live:t}){let n=i(!1);if(!e)return null;let r=()=>{n.value=!n.value},a=e.length>0?`${e.length.toLocaleString()} characters`:``,o=t?`Thinking…`:`Reasoning`;return u`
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
    `}function Pr({html:e}){let t=s(null);return r(()=>{jr(t.current)},[e]),u`
        <div class="msg-body markdown-body" ref=${t}
             dangerouslySetInnerHTML=${{__html:e}} />
    `}function Fr(e,t){let n=O.value;return e?`You`:t||n||``}function Ir({type:e,role:t,text:n,sealed:r,fromAgent:i,reasoning:a,ts:o}){let s=e===`user`?`user`:`agent`,c=Fr(e===`user`,i),d=e===`agent`&&r===!1,f=e===`agent`&&a?u`<${Nr} text=${a} live=${d} />`:null,p=typeof n==`string`&&n.trim().length>0,m=o&&!d;if(e===`agent`&&r){let e=p?l(n):``;return u`
            <div class="msg ${s}">
                <div class="msg-label-row">
                    <div class="msg-label">${c}</div>
                    ${m&&u`<${Mr} ts=${o} />`}
                </div>
                ${f}
                ${p&&u`<${Pr} html=${e} />`}
            </div>
        `}return u`
        <div class="msg ${s}">
            <div class="msg-label-row">
                <div class="msg-label">${c}</div>
                ${m&&u`<${Mr} ts=${o} />`}
            </div>
            ${f}
            ${(p||d)&&u`
                <div class="msg-body ${d?`streaming-cursor`:``}">${n}</div>
            `}
        </div>
    `}function Lr({role:e,fromAgent:t,ts:n,url:r,alt:i}){let a=e===`user`&&!t;return u`
        <div class="msg ${a?`user`:`agent`}">
            <div class="msg-label-row">
                <div class="msg-label">${Fr(a,t)}</div>
                ${n&&u`<${Mr} ts=${n} />`}
            </div>
            <div class="msg-body">
                ${r?u`<img class="msg-image" src=${r} alt=${i||``} />`:`[Image${i?`: `+i:``}]`}
                ${i&&u`<div class="msg-image-caption">${i}</div>`}
            </div>
        </div>
    `}function Rr({pending:e,queuedBehind:t,source:n}){let r=`Thinking`,i=`thinking-indicator`;return e?(r=`Sending`,i=`pending-indicator`):t>0?(r=`Queued, position ${t}`,i=`queued-indicator`):n&&n.startsWith(`peer:`)?r=`Replying to message from `+n.slice(5):n===`job`?r=`Running scheduled job`:n===`subagent`&&(r=`Processing subagent result`),u`
        <div class="msg agent msg--status">
            <div class="msg-label-row">
                <div class="msg-label">${O.value||`Agent`}</div>
            </div>
            <div class="msg-body ${i}">${r}</div>
        </div>
    `}function zr({usage:e}){if(!e)return null;let t=e.prompt_tokens||0,n=e.completion_tokens||0;if(t+n===0)return null;let r=e.reasoning_tokens,i=e=>e.toLocaleString(),a=typeof r==`number`&&r>0?`, ${i(r)} reasoning`:``;return u`<div class="msg-tokens">${i(t)} tokens in, ${i(n)} out${a}</div>`}function Br({text:e,code:t}){return u`
        <div class="msg msg-error ${t?`msg-error--${t.toLowerCase()}`:``}" data-code=${t||``}>
            <div class="msg-error-body">
                <div class="msg-error-title">Error</div>
                <div class="msg-error-text">${e}</div>
            </div>
        </div>
    `}function Vr({id:e,text:t,code:n}){let r=i(!1),a=i(!1);return a.value?null:u`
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
                        <${en} />
                    </button>
                </div>
                ${!r.value&&u`
                    <div class="msg-warning-text">${t}</div>
                `}
            </div>
        </div>
    `}function Hr({text:e}){return u`
        <div class="msg-system">
            ${e}
        </div>
    `}function Ur({status:e,error:t}){return!e||e===`completed`?u`<div class="run-boundary run-boundary--completed" />`:u`
        <div class="run-boundary ${e===`failed`?`run-boundary--failed`:e===`cancelled`?`run-boundary--cancelled`:``}">
            <span class="run-boundary-label">${e===`failed`?`run failed`:e===`cancelled`?`run cancelled`:`run ${e}`}</span>
        </div>
        ${e===`failed`&&t&&u`
            <div class="run-boundary-error">${t}</div>
        `}
    `}function Wr({peer:e,reason:t,detail:n}){return u`
        <div class="dm-ended-banner">
            <span class="dm-ended-label">DM conversation with ${e} ended</span>
            <span class="dm-ended-reason">${t}</span>
            ${n&&u`<span class="dm-ended-detail">${n}</span>`}
        </div>
    `}function Gr(e,t){if(!t)return``;switch(e){case`shell`:case`shell_exec`:return t.command?t.command:t.argv?t.argv.join(` `):``;case`fs_read`:return t.path||``;case`fs_write`:return`${t.mode===`append`?`(append) `:``}${t.path||``}`;case`fs_list`:return t.path||`.`;case`workspace_write`:return`${t.file||``}: ${(t.content||``).slice(0,60)}`;case`http_get`:if(!t.url)return``;try{return new URL(t.url).hostname+` `+t.url}catch{return t.url}case`math`:return t.operation?t.operation+`(`+[t.a,t.b,t.n].filter(e=>e!==void 0).join(`, `)+`)`:``;case`echo`:return t.message||t.text||``;case`send_message`:return t.to?`to ${t.to}`:``;case`invoke_agent`:{let e=t.name||t.subagent_name||``,n=t.task||``;return e&&n?`${e}: ${n.length>60?n.slice(0,60)+`…`:n}`:e}case`read_session`:return(t.session_id?t.session_id.slice(0,8)+`…`:``)+(t.last_n?` (last ${t.last_n})`:``);case`read_subagent_session`:return(t.name||``)+(t.last_n?` (last ${t.last_n})`:``);case`list_agents`:case`list_my_sessions`:return``;case`read_messages`:return t.from?`from ${t.from}`:``;case`ignore_message`:return t.from?`from ${t.from}`:``;default:{let e=Object.entries(t);return e.map(([t,n])=>{let r=typeof n==`string`?n:JSON.stringify(n);return e.length>1?`${t}=${r}`:r}).join(` `)}}}function Kr(e){return e<1024?e+` B`:e<1024*1024?(e/1024).toFixed(1)+` KB`:(e/(1024*1024)).toFixed(1)+` MB`}var qr=2e3,Jr=800;function Yr(e){if(!e)return``;let t=e.replace(/\\/g,`/`).split(`/`).filter(Boolean);return t.length<=2?t.join(`/`):`…/`+t.slice(-2).join(`/`)}function Y(e){return typeof e==`object`&&!!e&&typeof e.error==`string`}function Xr(e){if(typeof e!=`object`||!e||Y(e))return null;let t=typeof e.task_id==`string`?e.task_id:null,n=typeof e.status==`string`?e.status:null,r=typeof e.command==`string`?e.command:null,i=typeof e.exit_code==`number`?e.exit_code:null,a=typeof e.stdout==`string`?e.stdout:``,o=typeof e.stderr==`string`?e.stderr:``,s=typeof e.error==`string`?e.error:null,c=typeof e.message==`string`?e.message:null;return t&&(n===`submitted`||n===`unknown`||n===`not_found_or_still_running`)?u`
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
    `}function Zr(e,t){if(typeof e!=`object`||!e||Y(e)||typeof e.content!=`string`)return null;let n=t&&t.path||``,r=typeof e.lines_returned==`number`?e.lines_returned:null,i=typeof e.total_lines==`number`?e.total_lines:null,a=e.has_more_before===!0,o=e.has_more_after===!0,s=typeof e.note==`string`?e.note:null,c=e.byte_budget_exceeded===!0,l=e.line_truncated===!0,d=[];r!=null&&i!=null?r===i?d.push(`${r} lines (full file)`):d.push(`${r} of ${i} lines`):r!=null&&d.push(`${r} lines`),a&&d.push(`more before`),o&&d.push(`more after`),c&&d.push(`byte-budget exceeded`),l&&d.push(`per-line truncated`);let f=d.join(` · `),p=e.content||``;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label tc-file-header">
                ${n?Yr(n):`File content`}
            </div>
            ${p?u`<pre class="tc-detail-content tc-code-block">${p}</pre>`:u`<pre class="tc-detail-content tc-detail-muted">${s||`(empty)`}</pre>`}
            ${f&&u`<div class="tc-detail-footer">${f}</div>`}
            ${p&&s&&u`<div class="tc-detail-footer">${s}</div>`}
        </div>
    `}function Qr(e){if(typeof e!=`object`||!e||Y(e))return null;let t=typeof e.path==`string`&&e.path||typeof e.file==`string`&&e.file||null,n=typeof e.replacements==`number`?e.replacements:null,r=typeof e.mode==`string`?e.mode:null,i=e.ok===!0;return t?u`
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
    `:null}function $r(e){if(typeof e!=`object`||!e||Y(e)||!Array.isArray(e.matches))return null;let t=e.matches,n=e.truncated===!0,r=typeof e.truncated_lines==`number`&&e.truncated_lines>0?e.truncated_lines:0;if(t.length===0)return u`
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
    `}function ei(e){if(typeof e!=`object`||!e||Y(e)||!Array.isArray(e.files))return null;let t=e.files,n=typeof e.total==`number`?e.total:t.length,r=e.truncated===!0;if(t.length===0)return u`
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
    `}function ti(e){if(typeof e!=`object`||!e||Y(e)||!Array.isArray(e.entries))return null;let t=typeof e.path==`string`?e.path:``,n=e.entries;return n.length===0?u`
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
    `}function ni(e,t,n){let r=n&&n.showFull;if(typeof e!=`object`||!e||Y(e))return null;let i=typeof e.status==`number`?e.status:null,a=typeof e.content_type==`string`?e.content_type:null,o=e.body;if(i==null&&o===void 0)return null;let s=a&&a.toLowerCase().includes(`application/json`),c;if(typeof o==`string`)c=o;else if(o==null)c=``;else try{c=JSON.stringify(o,null,2)}catch{c=String(o)}let l=c.length>qr,d=r&&!r.value&&l?c.slice(0,qr)+`…`:c,f=e=>{e.stopPropagation(),r&&(r.value=!r.value)},p=i!=null&&i>=200&&i<400?`tc-kv-badge`:`tc-kv-badge tc-kv-badge-fail`,m=[];if(e.headers&&typeof e.headers==`object`&&!Array.isArray(e.headers)){let t=Object.keys(e.headers).sort();for(let n of t){let t=e.headers[n];if(Array.isArray(t))for(let e of t)m.push([n,typeof e==`string`?e:String(e)]);else typeof t==`string`&&m.push([n,t])}}let h=m.length;return u`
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
    `}function ri(e,t,n){let r=n&&n.showFull;if(typeof e!=`object`||!e||Y(e))return null;let i=typeof e.task_id==`string`?e.task_id:null,a=typeof e.session_id==`string`?e.session_id:null,o=typeof e.response==`string`?e.response:``,s=t&&(t.name||t.subagent_name)||``;if(i)return u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Subagent (background)</div>
                <div class="tc-status-row">
                    ${s&&u`<span class="tc-kv-badge">${s}</span>`}
                    <span class="tc-kv-mono">task_id: ${i}</span>
                </div>
                ${a&&u`
                    <button class="tc-detail-link"
                        type="button"
                        onClick=${e=>{e.stopPropagation(),G(a,{logPrefix:`invokeAgentLink`})}}>
                        View full session
                    </button>
                `}
            </div>
        `;if(!o&&!a)return null;let c=o.length>Jr,l=r&&!r.value&&c?o.slice(0,Jr)+`…`:o;return u`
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
                    onClick=${e=>{e.stopPropagation(),G(a,{logPrefix:`invokeAgentLink`})}}>
                    View full session
                </button>
            </div>
        `}
    `}function ii(e){if(typeof e!=`object`||!e||Y(e))return null;let t=e.delivered===!0,n=typeof e.dm_session_id==`string`?e.dm_session_id:null,r=typeof e.note==`string`?e.note:null;return!t&&!n?null:u`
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
    `}function ai(e,t,n){let r=n&&n.tool;if(typeof e!=`object`||!e||Y(e))return null;let i=Array.isArray(e.messages)?e.messages:null,a=typeof e.summary==`string`&&e.summary.length>0?e.summary:null,o=typeof e.peer==`string`?e.peer:null,s=typeof e.subagent==`string`?e.subagent:null,c=typeof e.session_id==`string`?e.session_id:null,l=typeof e.note==`string`&&e.note.length>0?e.note:null,d=typeof e.message_count==`number`?e.message_count:typeof e.fallback_message_count==`number`?e.fallback_message_count:null,f=typeof e.showing==`number`?e.showing:typeof e.fallback_showing==`number`?e.fallback_showing:i?i.length:null;if(!i&&a){let e=[];return d!=null&&e.push(`${d} messages total`),c&&e.push(`session: ${c.slice(0,8)}…`),u`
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
    `}function oi(e){if(typeof e!=`object`||!e||Y(e)||!Array.isArray(e.agents))return null;let t=e.agents;return t.length===0?u`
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
    `}function si(e){if(typeof e!=`object`||!e||Y(e)||!Array.isArray(e.sessions))return null;let t=e.sessions,n=typeof e.total==`number`?e.total:t.length,r=typeof e.showing==`number`?e.showing:t.length;if(t.length===0)return u`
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
    `}function ci(e){if(Y(e))return null;let t;if(typeof e==`string`)t=e;else if(e&&typeof e==`object`)try{t=JSON.stringify(e,null,2)}catch{return null}else if(typeof e==`number`||typeof e==`boolean`)t=String(e);else return null;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Echoed</div>
            <pre class="tc-detail-content">${t}</pre>
        </div>
    `}function li(e){return Y(e)||typeof e!=`number`?null:u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Result</div>
            <div class="tc-status-row">
                <span class="tc-kv-badge">${e}</span>
            </div>
        </div>
    `}function ui(e){if(typeof e!=`object`||!e||Y(e))return null;let t=typeof e.iso==`string`?e.iso:null,n=typeof e.human==`string`?e.human:null,r=typeof e.timezone==`string`?e.timezone:null,i=typeof e.local_iso==`string`?e.local_iso:null,a=typeof e.local_human==`string`?e.local_human:null,o=typeof e.local_timezone==`string`?e.local_timezone:null,s=typeof e.utc_offset==`string`?e.utc_offset:null;return!t&&!i?null:u`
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
    `}function di(e){if(typeof e!=`object`||!e||Y(e)||e.ignored!==!0)return null;let t=typeof e.reason==`string`?e.reason:``;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Ignored</div>
            <div class="tc-status-row">
                <span class="tc-kv-badge">ignored</span>
                ${t&&u`<span class="tc-kv-meta">${t}</span>`}
            </div>
        </div>
    `}function fi(e,t,n,r){if(t==null)return null;switch(e){case`shell`:case`shell_exec`:return Xr(t);case`fs_read`:return Zr(t,n);case`fs_write`:case`workspace_write`:case`fs_edit`:return Qr(t);case`fs_grep`:return $r(t);case`fs_glob`:return ei(t);case`fs_list`:return ti(t);case`http_get`:return ni(t,n,r);case`invoke_agent`:return ri(t,n,r);case`send_message`:return ii(t);case`read_messages`:case`read_session`:case`read_subagent_session`:return ai(t,n,{...r,tool:e});case`list_agents`:return oi(t);case`list_my_sessions`:return si(t);case`ignore_message`:return di(t);case`echo`:return ci(t);case`math`:return li(t);case`datetime`:return ui(t);default:return null}}var pi=500,mi=200;function hi(e,t){return typeof e==`string`?e.length<=t?e:e.slice(0,t)+`…`:``}var gi={fs_edit:[`old_string`,`new_string`],invoke_agent:[`task`],send_message:[`message`],ignore_message:[`reason`],echo:[`message`,`text`]};function _i(e,t){if(!t||typeof t!=`object`)return!1;let n=gi[e];if(!n)return!1;for(let e of n){let n=t[e];if(typeof n==`string`&&n.length>mi)return!0}return!1}function vi(e){if(e==null)return``;if(e<1e3)return e+`ms`;if(e<6e4)return(e/1e3).toFixed(1)+`s`;let t=Math.floor(e/6e4),n=Math.round(e%6e4/1e3);return t+`m `+n+`s`}function yi(e){if(e==null)return``;if(typeof e==`string`)try{let t=JSON.parse(e);return JSON.stringify(t,null,2)}catch{return e}return JSON.stringify(e,null,2)}function bi(e){if(e==null)return 0;let t=typeof e==`string`?e:JSON.stringify(e);return new Blob([t]).size}function xi(e,t){if(!t)return null;switch(e){case`shell`:case`shell_exec`:if(t.command)return u`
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
                        <pre class="tc-detail-content tc-code-block">${hi(t.old_string,mi)}</pre>
                    </div>
                `}
                ${t.new_string&&u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Replace with</div>
                        <pre class="tc-detail-content tc-code-block">${hi(t.new_string,mi)}</pre>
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
                        <pre class="tc-detail-content">${hi(t.task,mi)}</pre>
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
                        <pre class="tc-detail-content">${hi(t.message,mi)}</pre>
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
                    ${e?u`<pre class="tc-detail-content">${hi(e,mi)}</pre>`:u`<div class="tc-detail-footer">no reason given</div>`}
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
                    <pre class="tc-detail-content">${hi(t.message||t.text||``,mi)}</pre>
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
            `}}let n=yi(t);return n?u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Parameters</div>
            <pre class="tc-detail-content">${n}</pre>
        </div>
    `:null}function Si({params:e}){let t=yi(e);return t?u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Parameters (raw)</div>
            <pre class="tc-detail-content">${t}</pre>
        </div>
    `:null}function Ci({tool:e,params:t,panelRef:n}){let a=i(!1);r(()=>{jr(n?.current,`pre.tc-code-block`)});let o=xi(e,t);return o?_i(e,t)?u`
        ${a.value?u`<${Si} params=${t} />`:o}
        <div class="tc-detail-rawtoggle">
            <button class="tc-show-more" onClick=${e=>{e.stopPropagation(),a.value=!a.value}}>
                ${a.value?`Hide raw params`:`View raw params`}
            </button>
        </div>
    `:o:null}function wi({result:e,isFail:t,showFull:n,label:r,blockedTarget:i}){let a=yi(e);if(!a)return null;let o=a.length>pi,s=!n.value&&o?a.slice(0,pi)+`…`:a,c=n.value?` tc-detail-expanded`:``;return u`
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
    `}function Ti({tool:e,params:t,result:n,isFail:a,isCancelled:o,showFull:s,panelRef:c}){let l=i(!1);if(r(()=>{jr(c?.current,`pre.tc-code-block`)}),n==null&&!a)return null;let d=a&&typeof n==`object`&&n&&typeof n.target==`string`&&n.target.length>0?n.target:null;if(a)return u`<${wi} result=${n} isFail=${!0}
            showFull=${s} label="Error" blockedTarget=${d} />`;if(o)return u`<${wi} result=${n} isFail=${!1}
            showFull=${s} label="Result (cancelled)" />`;let f=fi(e,n,t,{showFull:s});return f?u`
        ${l.value?u`<${wi} result=${n} isFail=${!1}
                showFull=${s} label="Result (raw)" />`:f}
        <div class="tc-detail-rawtoggle">
            <button class="tc-show-more" onClick=${e=>{e.stopPropagation(),l.value=!l.value}}>
                ${l.value?`Hide raw`:`View raw`}
            </button>
        </div>
    `:u`<${wi} result=${n} isFail=${!1}
            showFull=${s} label="Result" />`}function Ei({tool:e,params:t,status:n,result:a,id:o,sourceAgent:c,durationMs:l}){let d=i(!1),f=i(!1),p=e=>{e.stopPropagation(),d.value=!d.value},m=s(null);r(()=>{d.value&&jr(m.current,`pre.tc-code-block`)});let h=Gr(e,t),g=h.length>80?h.slice(0,80)+`…`:h,_=n===`running`,v=n===`fail`,y=n===`done`,b=n===`cancelled`,x=e===`send_message`,S=v?`tc-fail`:y?`tc-done`:b?`tc-cancelled`:`tc-running`,C=vi(l),w=a==null?0:bi(a),T=w>=100?Kr(w):``;return u`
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
                    ${u`<${Ci} tool=${e} params=${t}
                        panelRef=${m} />`}
                    ${u`<${Ti} tool=${e} params=${t}
                        result=${a} isFail=${v} isCancelled=${b}
                        showFull=${f} panelRef=${m} />`}
                </div>
            `}
        </div>
    `}function Di({children:e,count:t}){return t<=1?e:u`
        <div class="tc-group">
            <div class="tc-group-label">${t} tool calls</div>
            ${e}
        </div>
    `}function Oi(e,t){return e?e.length<=t?e:e.slice(0,t)+`...`:``}function ki(e){switch(e){case`system`:return`cd-role-system`;case`user`:return`cd-role-user`;case`assistant`:return`cd-role-assistant`;case`tool`:return`cd-role-tool`;default:return``}}function Ai(e){return e==null?`--`:Number(e).toLocaleString()}function ji({msg:e,index:t}){let n=i(!1),r=e.role||`unknown`,a=e.content||``,o=e.tool_calls&&e.tool_calls.length>0,s=!!e.tool_call_id,c=Oi(a,120),l=`[${t}] ${r}`;if(s&&(l+=` (tool_result)`),o){let t=e.tool_calls.map(e=>e.function?.name||`?`).join(`, `);l+=` -> ${t}`}return u`
        <div class="cd-msg" role="button" tabindex="0" aria-expanded=${n.value}
             onClick=${e=>{e.stopPropagation(),n.value=!n.value}}
             onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),e.stopPropagation(),n.value=!n.value)}}>
            <div class="cd-msg-header">
                <span class="chev cd-msg-chevron ${n.value?`chev--open`:``}" aria-hidden="true"></span>
                <span class="cd-msg-role ${ki(r)}">${r}</span>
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
    `}function Mi({messages:e,toolNames:t,totalTokens:n,systemTokens:r,historyMessageCount:a,agentName:o,agentId:s}){let c=i(!1),l=e=>{e.stopPropagation(),c.value=!c.value},d=Array.isArray(e)?e.length:0,f=o?`Context sent to LLM (${o})`:`Context sent to LLM`;return u`
        <div class="cd-row" role="button" tabindex="0" aria-expanded=${c.value}
             onClick=${l} onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),l(e))}}>
            <div class="cd-header">
                <span class="chev cd-chevron ${c.value?`chev--open`:``}" aria-hidden="true"></span>
                <span class="tag cd-icon">Debug</span>
                <span class="cd-title">${f}</span>
                <span class="cd-stats">
                    ${Ai(n)} tokens, ${d} messages, ${(t||[]).length} tools
                </span>
            </div>
            ${c.value&&u`
                <div class="cd-detail" onClick=${e=>e.stopPropagation()}>
                    <!-- Token breakdown -->
                    <div class="cd-section">
                        <div class="cd-section-label">Token breakdown</div>
                        <div class="cd-token-grid">
                            <span class="cd-token-label">System prompt:</span>
                            <span class="cd-token-value">${Ai(r)}</span>
                            <span class="cd-token-label">History messages:</span>
                            <span class="cd-token-value">${a}</span>
                            <span class="cd-token-label">Total estimated:</span>
                            <span class="cd-token-value cd-token-total">${Ai(n)}</span>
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
                                <${ji} key=${t} msg=${e} index=${t} />
                            `)}
                        </div>
                    </div>
                </div>
            `}
        </div>
    `}async function Ni(e,t){try{await g(`/approvals/${e}`,{decision:t})}catch(e){throw console.error(`[resolveApproval] failed:`,e),e}}function Pi(e){return`approval-`+e}function Fi({approvalId:e,tool:t,params:n}){let r=i(null),a=i(!1),o=async t=>{if(!r.value){r.value=t,a.value=!1;try{await Ni(e,t)}catch{r.value=null,a.value=!0}}},s=r.value!==null,c=xi(t,n),l=JSON.stringify(n,null,2),d=Pi(e)+`-title`;return u`
        <section class="approval-card" id=${Pi(e)} tabindex="-1"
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
    `}function Ii(e){return typeof e==`string`&&e.endsWith(`...`)}function Li({runId:e,summary:t,truncated:n}={}){return e?typeof n==`boolean`?n:Ii(t):!1}function Ri({jobSessionUuid:e}={}){return typeof e==`string`&&e.length>0?e:null}function zi(e,t){return typeof t==`string`&&t.length>0?t:e||``}var Bi=150;function Vi(e){if(!e)return``;try{return new Date(e).toLocaleTimeString(void 0,{hour:`2-digit`,minute:`2-digit`})}catch{return``}}function Hi(e){switch(e){case`success`:return`Completed`;case`error`:return`Failed`;case`cancelled`:return`Cancelled`;default:return`Finished`}}function Ui({jobName:e,status:t,summary:n,ts:a,runId:o,truncated:s,jobSessionUuid:c,jobSessionId:d}){let f=i(!1),p=i(null),m=i(!1),h=n&&n.length>Bi,g=!h||f.value;r(()=>{if(!f.value||p.value!==null||m.value||!Li({runId:o,summary:n,truncated:s}))return;m.value=!0;let e=!1;return ct(o).then(t=>{e||(p.value=zi(n,t&&t.response))}).catch(()=>{e||(p.value=n||``)}).finally(()=>{e||(m.value=!1)}),()=>{e=!0}},[f.value,o,n,s]);let _=p.value==null?n:p.value,v=`job-card--${t||`success`}`,y=Vi(a),b=Hi(t),x=()=>{f.value=!f.value},S=Ri({jobSessionUuid:c}),C=e=>{e.stopPropagation(),S&&G(S,{logPrefix:`job-card`})},w=_?l(_):``;return u`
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
                                ${n.slice(0,Bi)}...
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
    `}var Wi=200;function Gi(e){if(e==null)return``;if(e<1e3)return e+`ms`;if(e<6e4)return(e/1e3).toFixed(1)+`s`;let t=Math.floor(e/6e4),n=Math.round(e%6e4/1e3);return t+`m `+n+`s`}function Ki(e){switch(e){case`done`:return`Completed`;case`fail`:return`Failed`;case`cancelled`:return`Cancelled`;default:return`Completed`}}function qi({name:e,task:t,status:n,toolCount:r,durationMs:a,sessionId:o,summary:s}){let c=i(!1),l=`sa-card--${n||`done`}`,d=Ki(n),f=Gi(a),p=s&&s.length>Wi,m=!c.value&&p?s.slice(0,Wi)+`…`:s;return u`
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
    `}function Ji(e){let t=A.value.filter((t,n)=>n!==e);A.value=t,jn(x.value,t)}function Yi(){let e=A.value;return e.length===0?null:u`
        <div id="message-queue">
            ${e.map((e,t)=>u`
                <div class="queued-msg">
                    <span class="tag queued-msg-label">Queued</span>
                    <span class="queued-msg-text">${e.text}</span>
                    <button class="icon-btn queued-msg-remove" type="button"
                            title="Remove from queue" aria-label="Remove queued message"
                            onClick=${()=>Ji(t)}><${en} /></button>
                </div>
            `)}
        </div>
    `}async function Xi(e,t){let n=t?.sessionId||x.value,r=N.value;if(!r)return n?Ze(e=>[...e,{id:ae(),type:`error`,text:`Select an agent before sending a message.`}],n):console.warn(`[startRun] rejected: no agent or session selected`),!1;if(!n)return console.warn(`[startRun] rejected: no session selected`),!1;if(ie(n).length>0)return!1;let i=new Date().toISOString(),a={id:ae(),type:`user`,role:`user`,text:e,ts:i};oe(n,e,a,[{id:ae(),type:`thinking`,pending:!0}]);try{let i=await ot({session_id:n,agent_id:r,input:{type:`text`,text:e}});n&&i?.run_id&&(S(n,a.id,i.run_id),!t?.queued&&!F.value&&A.value.length>0&&await Zi(A.value[0],n))}catch(e){ee(n,{messageId:a.id}),Ze(t=>[...t.filter(e=>e.type!==`thinking`),{id:ae(),type:`error`,text:`Failed to start run: ${e.error?.message||e.message||e.status||`unknown error`}`}],n),console.error(`[startRun] failed:`,e)}return!0}async function Zi(e,t){let n=A.value;if(n[0]!==e)return!1;let r=await Xi(e.text,{sessionId:t,queued:!0}),i=A.value,a=Pn(i,e,r);if(a===i){let i=Pn(n,e,r);return i===n?!1:(jn(t,i),!0)}return A.value=a,jn(t,a),!F.value&&a.length>0&&await Zi(a[0],t),!0}function Qi(e){let t=e.current.value.trim();if(!t||!x.value||!N.value)return;let n=x.value;if(!(!F.value&&ie(n).length>0)){if(e.current.value=``,e.current.style.height=`auto`,kn(n),F.value){let r=[...A.value,{text:t}];A.value=r,jn(n,r),e.current.focus();return}Xi(t)}}async function $i(){if(F.value)try{await lt(F.value)}catch{}}function ea(e){e.style.height=`auto`,e.style.height=Math.min(e.scrollHeight,150)+`px`}function ta(){let e=s(null),t=P.value.length>0,n=!!x.value,i=!!N.value,a=t&&i&&n,o=!!F.value,c=P.value.find(e=>e.id===N.value)?.name,l=i?c?`Message ${c}`:`Send a message`:`Select an agent to send a message`,d=x.value;return r(()=>{let t=e.current;t&&(t.value=Dn(d),ea(t));let n=An(d),r=Fn({restoredQueue:n,activeRunId:F.value,activeAgentId:N.value});n.length>0&&(A.value=n),r.drain&&Zi(r.head,d).catch(e=>{console.error(`[queue] mount drain failed:`,e)})},[d]),u`
        <div id="input-area">
            <div class="input-container">
                <textarea id="prompt" ref=${e} rows="1"
                          placeholder=${l}
                          aria-label="Message input"
                          aria-describedby="prompt-hint"
                          disabled=${!a}
                          onKeyDown=${t=>{t.key===`Enter`&&!t.shiftKey&&(t.preventDefault(),Qi(e))}}
                          onInput=${()=>{let t=e.current;t&&(ea(t),On(d,t.value))}}></textarea>
                <div class="composer-actions">
                    <span class="composer-hint" id="prompt-hint">${a?o?`Enter queues this message for after the current run`:`Enter to send, Shift+Enter for a new line`:``}</span>
                    ${o?u`<button id="cancel-run" class="btn btn-stop" type="button"
                                       title="Stop the current run" aria-label="Stop run"
                                       onClick=${$i}><${nn} />Stop run</button>`:u`<button id="send" class="btn btn-primary" type="button" disabled=${!a}
                                       title="Send (Enter)" aria-label="Send message"
                                       onClick=${()=>Qi(e)}><${tn} />Send</button>`}
                </div>
            </div>
        </div>
    `}var na=()=>k(`/agents`),ra=e=>g(`/agents`,e),ia=(e,t)=>v(`/agents/${e}`,t),aa=e=>d(`/agents/${e}`),oa=e=>g(`/agents/${e}/default`),sa={"claude-opus-4-7":{name:`Claude Opus 4.7`,provider:`anthropic`},"claude-opus-4-6":{name:`Claude Opus 4.6`,provider:`anthropic`},"claude-sonnet-4-6":{name:`Claude Sonnet 4.6`,provider:`anthropic`},"claude-sonnet-4-5":{name:`Claude Sonnet 4.5`,provider:`anthropic`},"claude-haiku-4-5":{name:`Claude Haiku 4.5`,provider:`anthropic`},"gpt-5.4":{name:`GPT-5.4`,provider:`openai`},"gpt-5.4-mini":{name:`GPT-5.4 mini`,provider:`openai`},"gpt-5.4-nano":{name:`GPT-5.4 nano`,provider:`openai`},"gpt-4.1":{name:`GPT-4.1`,provider:`openai`},"gpt-4.1-mini":{name:`GPT-4.1 mini`,provider:`openai`},"gpt-4.1-nano":{name:`GPT-4.1 nano`,provider:`openai`},"gpt-4o":{name:`GPT-4o`,provider:`openai`},"gpt-4o-mini":{name:`GPT-4o mini`,provider:`openai`},"o4-mini":{name:`o4-mini`,provider:`openai`},o3:{name:`o3`,provider:`openai`},"o3-mini":{name:`o3-mini`,provider:`openai`},"grok-4.20":{name:`Grok 4.20`,provider:`xai`},"grok-4-fast":{name:`Grok 4 Fast`,provider:`xai`},"grok-3":{name:`Grok 3`,provider:`xai`},"grok-3-mini":{name:`Grok 3 mini`,provider:`xai`},"deepseek-chat":{name:`DeepSeek Chat (V3)`,provider:`deepseek`},"deepseek-reasoner":{name:`DeepSeek Reasoner (R1)`,provider:`deepseek`},"mistral-large-latest":{name:`Mistral Large`,provider:`mistral`},"mistral-medium-latest":{name:`Mistral Medium`,provider:`mistral`},"mistral-small-latest":{name:`Mistral Small`,provider:`mistral`},"codestral-latest":{name:`Codestral`,provider:`mistral`},"ministral-8b-latest":{name:`Ministral 8B`,provider:`mistral`},"open-mistral-nemo":{name:`Mistral Nemo`,provider:`mistral`},"llama-3.3-70b-versatile":{name:`Llama 3.3 70B`,provider:`groq`},"llama-3.1-8b-instant":{name:`Llama 3.1 8B (Instant)`,provider:`groq`},"deepseek-r1-distill-llama-70b":{name:`DeepSeek R1 Distill (70B)`,provider:`groq`},"qwen-2.5-32b":{name:`Qwen 2.5 32B`,provider:`groq`},"qwen2.5-coder:32b":{name:`Qwen 2.5 Coder 32B`,provider:`ollama`},"deepseek-r1:7b":{name:`DeepSeek R1 7B`,provider:`ollama`},"llama3.3:70b":{name:`Llama 3.3 70B`,provider:`ollama`},"deepseek/deepseek-r1":{name:`DeepSeek R1`,provider:`openrouter`},"deepseek/deepseek-chat-v3-0324":{name:`DeepSeek Chat v3`,provider:`openrouter`},"anthropic/claude-haiku-5.5":{name:`Claude Haiku 5.5`,provider:`openrouter`},"z-ai/glm-5.2":{name:`GLM 5.2`,provider:`openrouter`},"z-ai/glm-5.1":{name:`GLM 5.1`,provider:`openrouter`},"minimax/minimax-m2.7":{name:`MiniMax M2.7`,provider:`openrouter`},"xiaomi/mimo-v2-pro":{name:`MiMo v2-pro`,provider:`openrouter`},"moonshotai/kimi-k2.6":{name:`Kimi K2.6`,provider:`openrouter`},"google/gemma-4-31b-it":{name:`Gemma 4 31B`,provider:`openrouter`}},ca=`claude-opus-4-7,claude-sonnet-4-6,claude-haiku-4-5,claude-opus-4-6,gpt-5.4,gpt-5.4-mini,gpt-5.4-nano,gpt-4.1,gpt-4.1-mini,gpt-4o,gpt-4o-mini,o4-mini,o3,grok-4.20,grok-4-fast,grok-3-mini,deepseek-chat,deepseek-reasoner,mistral-large-latest,mistral-small-latest,codestral-latest,llama-3.3-70b-versatile,llama-3.1-8b-instant,deepseek-r1-distill-llama-70b,qwen2.5-coder:32b,deepseek-r1:7b,llama3.3:70b,anthropic/claude-haiku-5.5,z-ai/glm-5.2,deepseek/deepseek-r1,deepseek/deepseek-chat-v3-0324,z-ai/glm-5.1,minimax/minimax-m2.7,xiaomi/mimo-v2-pro,moonshotai/kimi-k2.6,google/gemma-4-31b-it`.split(`,`);function la(e){if(!e)return``;let t=sa[e];return t?t.name:e}function ua(e){if(!e)return`unknown`;let t=sa[e];return t?t.provider:e.includes(`/`)?`openrouter`:e.includes(`:`)?`ollama`:e.startsWith(`claude`)?`anthropic`:e.startsWith(`gpt`)||/^o\d/.test(e)?`openai`:e.startsWith(`grok`)?`xai`:e.startsWith(`deepseek-`)?`deepseek`:e.startsWith(`mistral-`)||e.startsWith(`codestral-`)||e.startsWith(`ministral-`)||e.startsWith(`open-mistral-`)||e.startsWith(`open-mixtral-`)?`mistral`:e.startsWith(`llama-`)?`groq`:e.startsWith(`gemini-`)?`google`:`unknown`}var da={anthropic:`Anthropic`,openai:`OpenAI`,openrouter:`OpenRouter`,xai:`xAI`,deepseek:`DeepSeek`,mistral:`Mistral`,groq:`Groq`,ollama:`Ollama`,google:`Google`,unknown:`Custom`};function fa(e){if(!e)return``;if(e===`gemini`)return`Gemini`;let t=da[e];return t&&e!==`unknown`?t:e}function pa({modelId:e,provider:t}){let n=t||ua(e),r=da[n]||da.unknown;return u`
        <span class="model-provider-badge model-provider-badge--${n}"
              title=${`Provider: ${r}`}>${r}</span>
    `}function ma({modelId:e,showBadge:t=!0,muted:n=!1}){if(!e)return null;let r=la(e);return u`
        <span class="model-display ${n?`model-display--muted`:``}"
              title=${r===e?e:`${r} (${e})`}>
            <span class="model-name">${r}</span>
            ${t&&u`<${pa} modelId=${e} />`}
        </span>
    `}function ha({value:e,defaultValue:t,showBadge:n=!0}){let r=e&&e.trim?e.trim():e,i=!!r&&r!==t,a=r||t;if(!a)return u`<span class="model-display model-display--muted">unknown</span>`;let o=la(a),s=o===a?a:`${o} (${a})`;return i?u`
            <span class="model-display" title=${s}>
                <span class="model-override-pill" title="Per-run override">override</span>
                <span class="model-name">${o}</span>
                ${n&&u`<${pa} modelId=${a} />`}
            </span>
        `:u`
        <span class="model-display model-display--default" title=${s}>
            <span class="model-default-label">Default</span>
            <span class="model-name">${o}</span>
            ${n&&u`<${pa} modelId=${a} />`}
        </span>
    `}function ga({value:e,defaultValue:t}){let n=e&&e.trim?e.trim():e,r=!!n&&n!==t,i=n||t;return i?r?u`
            <span class="model-display">
                <span class="model-override-pill" title="Per-run override">override</span>
                <${pa} provider=${i} />
            </span>
        `:u`
        <span class="model-display model-display--default">
            <span class="model-default-label">Default</span>
            <${pa} provider=${i} />
        </span>
    `:u`<span class="model-display model-display--muted">unknown</span>`}function _a(e){return e===`Enter`||e===` `}function va(e){return!e||typeof e.key!=`string`||e.defaultPrevented?!1:_a(e.key)}function ya(e){return!(!e||e.defaultPrevented)}function ba(e,t){let n=!!e,r=!!t;return n===r?{}:{debug_mode:r}}function xa(e){return e==null?`inherit`:e===0?`disable`:`custom`}var Sa=e=>e&&e>0?String(e):``;function Ca(e){return{description:e.description||``,model:e.model||``,provider:e.provider||``,posture:e.posture||``,thinkingMode:xa(e.thinking_budget_tokens),thinkingDraft:Sa(e.thinking_budget_tokens),effort:e.reasoning_effort||``,geminiMode:xa(e.gemini_thinking_budget),geminiDraft:Sa(e.gemini_thinking_budget),summaryProvider:e.summary_provider||``,summaryModel:e.summary_model||``,debugMode:!!e.debug_mode,telegramAction:`keep`,telegramToken:``}}var wa={description:`description`,model:`model`,provider:`provider`,posture:`posture`,thinking_budget_tokens:`thinking`,clear_thinking_budget_tokens:`thinking`,reasoning_effort:`effort`,clear_reasoning_effort:`effort`,gemini_thinking_budget:`gemini`,clear_gemini_thinking_budget:`gemini`,summary_provider:`summaryProvider`,clear_summary_provider:`summaryProvider`,summary_model:`summaryModel`,clear_summary_model:`summaryModel`,debug_mode:`debugMode`,telegram_token:`telegram`},Ta={description:`general`,model:`general`,provider:`general`,posture:`general`,thinking:`reasoning`,effort:`reasoning`,gemini:`reasoning`,summaryProvider:`summaries`,summaryModel:`summaries`,telegram:`telegram`,debugMode:`debug`};function Ea(e,t,n,r,i){if(n===`inherit`)i!=null&&(e[`clear_${t}`]=!0);else if(n===`disable`)i!==0&&(e[t]=0);else if(n===`custom`){let n=parseInt(r,10);!isNaN(n)&&n>=0&&n!==i&&(e[t]=n)}}function Da(e,t,n,r){let i=(n||``).trim();i!==(r||``)&&(i===``?e[`clear_${t}`]=!0:e[t]=i)}function Oa(e,t){let n={};e.description!==(t.description||``)&&(n.description=e.description),(e.model||``)!==(t.model||``)&&(n.model=e.model||``),(e.posture||``)!==(t.posture||``)&&(n.posture=e.posture||``),(e.provider||``)!==(t.provider||``)&&(n.provider=e.provider||``),e.telegramAction===`set`&&e.telegramToken.trim()?n.telegram_token=e.telegramToken.trim():e.telegramAction===`remove`&&(n.telegram_token=``),Ea(n,`thinking_budget_tokens`,e.thinkingMode,e.thinkingDraft,t.thinking_budget_tokens);let r=t.reasoning_effort||null;e.effort===``?r!=null&&(n.clear_reasoning_effort=!0):e.effort!==r&&(n.reasoning_effort=e.effort),Ea(n,`gemini_thinking_budget`,e.geminiMode,e.geminiDraft,t.gemini_thinking_budget),Da(n,`summary_provider`,e.summaryProvider,t.summary_provider),Da(n,`summary_model`,e.summaryModel,t.summary_model),Object.assign(n,ba(t.debug_mode,e.debugMode));let i=[],a=[];for(let e of Object.keys(n)){let t=wa[e];i.includes(t)||i.push(t),a.includes(Ta[t])||a.push(Ta[t])}return{body:n,changed:i,sections:a}}function ka(e){let t={},n=(e.summaryModel||``).trim()!==``,r=(e.summaryProvider||``)!==``;return n&&!r&&(t.summaryProvider=`Choose a provider for the summary model.`),r&&!n&&(t.summaryModel=`Name a model for the summary provider.`),e.thinkingMode===`custom`&&e.thinkingDraft===``&&(t.thinking=`Enter a token count.`),e.geminiMode===`custom`&&e.geminiDraft===``&&(t.gemini=`Enter a token count.`),e.telegramAction===`set`&&e.telegramToken.trim()===``&&(t.telegram=`Paste the bot token.`),t}var Aa=`Emits a snapshot of the context window sent to the LLM on every turn, rendered below the chat. Applies from the next run.`;function ja(e){return`Each ${e} applies only when the agent is on that provider; the others are ignored.`}var Ma=`Optional cheaper model for compaction summaries and episodic memory. Set provider and model together, or neither.`,Na=[`a[href]`,`button:not([disabled])`,`input:not([disabled])`,`select:not([disabled])`,`textarea:not([disabled])`,`summary`,`[tabindex]:not([tabindex="-1"])`].join(`,`),Pa=[];function Fa(e){if(e){Pa.push(document.activeElement),e.focus({preventScroll:!0});return}let t=Pa.pop();t&&typeof t.focus==`function`&&document.contains(t)&&t.focus({preventScroll:!0})}function Ia(e){return Array.from(e.querySelectorAll(Na)).filter(e=>e.getAttribute(`tabindex`)!==`-1`&&e.getClientRects().length>0)}function La(e,t){if(e.key!==`Tab`||!t)return!1;let n=Ia(t);if(n.length===0)return e.preventDefault(),!0;let r=n[0],i=n[n.length-1],a=document.activeElement;return e.shiftKey&&(a===r||a===t||!t.contains(a))?(e.preventDefault(),i.focus(),!0):!e.shiftKey&&(a===i||!t.contains(a))?(e.preventDefault(),r.focus(),!0):!1}function Ra(e){return t=>{if(t.key===`Escape`){t.stopPropagation(),e();return}La(t,t.currentTarget.querySelector(`[role="dialog"]`))}}var za=`(max-width: 720px)`;function Ba({name:e,title:n,lead:i,sections:a,active:o,onSelect:s,unsaved:c=[],onClose:l,footer:d,children:f}){let p=a.find(e=>e.id===o)||a[0],m=t=>`${e}-tab-${t}`,[h,g]=t(()=>window.matchMedia(za).matches);return r(()=>{let e=window.matchMedia(za),t=()=>g(e.matches);return e.addEventListener(`change`,t),()=>e.removeEventListener(`change`,t)},[]),r(()=>{let t=document.getElementById(`${e}-pane`);t&&(t.scrollTop=0)},[p.id]),r(()=>{let t=t=>{let n=document.getElementById(`${e}-dialog`);!n||n.contains(t.target)||(t.key===`Escape`?l():t.key===`Tab`&&(t.preventDefault(),n.focus()))};return document.addEventListener(`keydown`,t),()=>document.removeEventListener(`keydown`,t)},[e,l]),u`
        <div class="settings-overlay open" onClick=${e=>{e.target===e.currentTarget&&c.length===0&&l()}} onKeyDown=${Ra(l)}>
            <div class="settings-modal" role="dialog" aria-modal="true" id=${`${e}-dialog`}
                 aria-labelledby=${`${e}-title`} tabindex="-1" ref=${Fa}>
                <header class="sd-head">
                    <div class="sd-head-text">
                        <h2 id=${`${e}-title`}>${n}</h2>
                        ${i&&u`<p class="sd-lead">${i}</p>`}
                    </div>
                    <button class="icon-btn sd-close" type="button"
                            aria-label=${`Close ${n}`} title="Close"
                            onClick=${l}><${en} /></button>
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
    `}function Va({count:e,saving:t,saved:n,error:r,onSave:i,onClose:a}){let o=`No unsaved changes`,s=``;return t?o=`Saving…`:e>0?(o=e===1?`1 unsaved change`:`${e} unsaved changes`,s=`sd-status--unsaved`):n&&(o=n,s=`sd-status--saved`),u`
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
    `}function Ha(e){requestAnimationFrame(()=>{let t=document.querySelector(`#${e}-dialog .settings-cancel`);t&&t.focus()})}function Ua({title:e,note:t,children:n}){let r=`sf-group-${e.toLowerCase().replace(/[^a-z0-9]+/g,`-`)}`;return u`
        <section class="sf-group" aria-labelledby=${r}>
            <h4 class="sf-group-title" id=${r}>${e}</h4>
            ${t&&u`<p class="sf-group-note">${t}</p>`}
            ${n}
        </section>
    `}function X({id:e,label:t,hint:n,warn:r,changed:i,group:a,below:o,children:s}){let c=[n&&`${e}-hint`,r&&`${e}-warn`,i&&`${e}-state`].filter(Boolean).join(` `),l=a?{"aria-labelledby":`${e}-label`}:{id:e};return c&&(l[`aria-describedby`]=c),r&&(l[`aria-invalid`]=`true`),u`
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
    `}function Z({attrs:e,value:t,onInput:n,unit:r,size:i=`md`,note:a,...o}){return u`
        <input ...${e} ...${o} class="settings-input sf-num sf-num--${i}" type="number"
               inputmode="numeric"
               value=${t}
               onInput=${e=>n(e.target.value)} />
        ${r&&u`<span class="sf-unit">${r}</span>`}
        ${a&&u`<span class="sf-unit sf-unit--note">${a}</span>`}
    `}function Wa({attrs:e,checked:t,onChange:n,disabled:r}){return u`
        <input ...${e} class="sf-switch" type="checkbox" role="switch"
               checked=${t}
               disabled=${r}
               onChange=${e=>n(e.target.checked)} />
        <span class="sf-switch-text" aria-hidden="true">${t?`On`:`Off`}</span>
    `}function Ga({attrs:e,name:t,value:n,options:r,onChange:i,inline:a}){return u`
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
    `}function Ka({rows:e}){return u`
        <dl class="sf-facts">
            ${e.map(([e,t])=>u`
                <div class="sf-fact" key=${e}>
                    <dt>${e}</dt>
                    <dd>${t}</dd>
                </div>
            `)}
        </dl>
    `}function qa(e){let t=Number(e);if(e===``||!Number.isFinite(t)||t<60)return``;for(let[e,n]of[[86400,`d`],[3600,`h`],[60,`min`]])if(t>=e){let r=t/e;return`= ${Number.isInteger(r)?r:r.toFixed(1)} ${n}`}return``}var Ja=[{id:`general`,label:`General`,lead:`What this agent runs on and how far it may act without asking. Anything left on the server default follows Settings.`},{id:`reasoning`,label:`Reasoning`,lead:ja(`row`)},{id:`summaries`,label:`Summaries`,lead:`${Ma} Leave both on the server default to follow Settings.`},{id:`telegram`,label:`Telegram`,title:`Telegram bot`,lead:`A bot token gives this agent its own Telegram bot. A change takes effect after the server restarts.`},{id:`debug`,label:`Debug`}],Ya=[`minimal`,`low`,`medium`,`high`],Xa=[`openai`,`anthropic`,`openrouter`],Za=[`openai`,`anthropic`,`openrouter`,`gemini`],Qa=e=>Number(e).toLocaleString();function $a(e){return e==null?`unset`:e===0?`off`:`${Qa(e)} tokens`}function eo({id:e,label:t,mode:n,draft:r,serverValue:i,changed:a,warn:o,onMode:s,onDraft:c}){let l=[{value:`inherit`,label:`Server default (${$a(i)})`},{value:`disable`,label:`Off`},{value:`custom`,label:`Custom`}];return u`
        <${X} id=${e} label=${t} group changed=${a} warn=${o}
                  below=${n===`custom`&&u`
                      <div class="sf-control sf-control--follow">
                          <${Z} attrs=${{id:`${e}-value`,"aria-label":`${t}, tokens`}}
                              unit="tokens" min="0" step="1024"
                              value=${r} onInput=${c} />
                      </div>
                  `}>
            ${t=>u`
                <${Ga} attrs=${t} name=${e} inline value=${n} options=${l}
                           onChange=${s} />
            `}
        <//>
    `}async function to(){try{let e=await na();return Ue(e.agents||e||[]),!0}catch(e){return console.error(`[agents] fetch failed:`,e),!1}}function no({agent:e,onClose:t}){let n=i(null),r=n.value||P.value.find(t=>t.id===e.id)||e,a=i(`general`),o=i(Ca(r)),s=i(!1),c=i(``),l=i(null),d=I.value,f=d.model||``,p=d.provider||``,m=d.posture||`guarded`,h=d.llm||{},g=d.context?.summary_provider||``,_=d.context?.summary_model||``,v=d.llm_providers||[],y=o.value,b=e=>t=>{o.value={...o.value,[e]:t},c.value=``},x=Oa(y,r),S=ka(y),C=e=>x.changed.includes(e),w=async()=>{s.value=!0,c.value=``,l.value=null;try{let e=await ia(r.id,x.body),t=await to(),i=t&&P.value.find(e=>e.id===r.id)||e;n.value=t?null:i,o.value=Ca(i);let a=x.changed.includes(`telegram`)?`Saved. The Telegram change needs a server restart.`:`Saved. Applies from the next run.`;c.value=t?a:`${a} The agent list could not be refreshed, so other views may show the old values until it is.`,Ha(`agent-edit`)}catch(e){l.value={title:`Not saved.`,items:[e.error?.message||e.message||`The server did not accept the request.`]}}finally{s.value=!1}},T=!!r.has_telegram,E=y.provider&&!Xa.includes(y.provider)?[...Xa,y.provider]:Xa,D=v.length>0?v:Za,O=y.summaryProvider&&!D.includes(y.summaryProvider)?[...D,y.summaryProvider]:D,ee=[{value:``,label:`Server default (${m})`},{value:`guarded`,label:`Guarded`,desc:`Asks you before a risky tool call.`},{value:`full_control`,label:`Full control`,desc:`Runs every tool without asking.`},{value:`autonomous`,label:`Autonomous`,desc:`Runs every tool without asking, and expects nobody to be watching: for background agents, scheduled jobs and subagents.`}],k=[{value:`keep`,label:T?`Keep it`:`None`},{value:`set`,label:T?`Replace it`:`Set a token`},...T?[{value:`remove`,label:`Remove it`}]:[]],te={general:()=>u`
            <${X} id="agent-description" label="Description" changed=${C(`description`)}
                      hint="A line about what this agent is for. Optional.">
                ${e=>u`
                    <input ...${e} class="settings-input" type="text"
                           value=${y.description}
                           onInput=${e=>b(`description`)(e.target.value)} />
                `}
            <//>
            <${X} id="agent-model" label="Model" changed=${C(`model`)}
                      hint="Leave empty to use the server default."
                      below=${u`
                          <p class="sf-readback">
                              Runs on <${ha} value=${y.model.trim()} defaultValue=${f} />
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
                        ${ca.map(e=>u`<option value=${e} key=${e} />`)}
                    </datalist>
                `}
            <//>
            <${X} id="agent-provider" label="Provider" changed=${C(`provider`)}
                      below=${u`
                          <p class="sf-readback">
                              Runs on <${ga} value=${y.provider} defaultValue=${p||`openai`} />
                          </p>
                      `}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${y.provider}
                            onChange=${e=>b(`provider`)(e.target.value)}>
                        <option value="">Server default (${fa(p||`openai`)})</option>
                        ${E.map(e=>u`<option value=${e} key=${e}>${fa(e)}</option>`)}
                    </select>
                `}
            <//>
            <${X} id="agent-posture" label="Posture" group changed=${C(`posture`)}>
                ${e=>u`
                    <${Ga} attrs=${e} name="agent-posture" value=${y.posture}
                               options=${ee} onChange=${b(`posture`)} />
                `}
            <//>
        `,reasoning:()=>u`
            <${eo} id="agent-thinking" label="Anthropic thinking budget"
                mode=${y.thinkingMode} draft=${y.thinkingDraft}
                serverValue=${h.anthropic?.thinking_budget_tokens}
                changed=${C(`thinking`)} warn=${S.thinking}
                onMode=${e=>{o.value={...o.value,thinkingMode:e,thinkingDraft:e===`custom`?o.value.thinkingDraft:``},c.value=``}}
                onDraft=${b(`thinkingDraft`)} />
            <${X} id="agent-effort" label="OpenAI reasoning effort" changed=${C(`effort`)}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${y.effort}
                            onChange=${e=>b(`effort`)(e.target.value)}>
                        <option value="">Server default (${h.openai?.reasoning_effort||`no override`})</option>
                        ${Ya.map(e=>u`<option value=${e} key=${e}>${e[0].toUpperCase()+e.slice(1)}</option>`)}
                    </select>
                `}
            <//>
            <${eo} id="agent-gemini" label="Gemini thinking budget"
                mode=${y.geminiMode} draft=${y.geminiDraft}
                serverValue=${h.gemini?.thinking_budget}
                changed=${C(`gemini`)} warn=${S.gemini}
                onMode=${e=>{o.value={...o.value,geminiMode:e,geminiDraft:e===`custom`?o.value.geminiDraft:``},c.value=``}}
                onDraft=${b(`geminiDraft`)} />
        `,summaries:()=>u`
            <${X} id="agent-summary-provider" label="Provider"
                      changed=${C(`summaryProvider`)} warn=${S.summaryProvider}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${y.summaryProvider}
                            onChange=${e=>b(`summaryProvider`)(e.target.value)}>
                        <option value="">Server default (${g?fa(g):`same as the agent`})</option>
                        ${O.map(e=>u`<option value=${e} key=${e}>${fa(e)}</option>`)}
                    </select>
                `}
            <//>
            <${X} id="agent-summary-model" label="Model"
                      changed=${C(`summaryModel`)} warn=${S.summaryModel}>
                ${e=>u`
                    <input ...${e} class="settings-input sf-mono" type="text"
                           list="agent-summary-model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder=${_||`server default`}
                           value=${y.summaryModel}
                           onInput=${e=>b(`summaryModel`)(e.target.value)} />
                    <datalist id="agent-summary-model-suggestions">
                        ${ca.map(e=>u`<option value=${e} key=${e} />`)}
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
            <${X} id="agent-telegram" label="Change" group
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
                    <${Ga} attrs=${e} name="agent-telegram" inline value=${y.telegramAction}
                               options=${k}
                               onChange=${e=>{o.value={...o.value,telegramAction:e,telegramToken:e===`set`?o.value.telegramToken:``},c.value=``}} />
                `}
            <//>
        `,debug:()=>u`
            <${X} id="agent-debug" label="Context-window inspection"
                      changed=${C(`debugMode`)} hint=${Aa}>
                ${e=>u`<${Wa} attrs=${e} checked=${y.debugMode} onChange=${b(`debugMode`)} />`}
            <//>
        `};return u`
        <${Ba}
            name="agent-edit"
            title=${`${r.name} settings`}
            sections=${Ja}
            active=${a.value}
            onSelect=${e=>{a.value=e}}
            unsaved=${x.sections}
            onClose=${t}
            footer=${u`
                <${Va} count=${x.changed.length} saving=${s.value} saved=${c.value}
                            error=${l.value} onSave=${w} onClose=${t} />
            `}>
            ${(te[a.value]||te.general)()}
        <//>
    `}async function ro(){try{let e=await na();Ue(e.agents||e||[])}catch(e){console.error(`[agents] fetch failed:`,e)}}function io({agent:e,isActive:t,onEdit:n}){let r=i(``),a=i(!1),o=i(null),s=I.value.model||``,c=I.value.provider||``;return u`
        <div class="agent-card ${t?`active`:``}"
             role="option"
             tabindex="0"
             aria-label=${`Select agent `+e.name}
             aria-selected=${t?`true`:`false`}
             onClick=${t=>{ya(t)&&Ht(e.id)}}
             onKeyDown=${t=>{t.target===t.currentTarget&&va(t)&&(t.preventDefault(),Ht(e.id))}}>
            <div class="agent-card-header">
                <span class="agent-card-name">${e.name}</span>
                ${e.is_default&&u`<span class="agent-badge">default</span>`}
            </div>
            <div class="agent-card-meta agent-card-meta--model">
                <span class="agent-card-meta-label">Model</span>
                <${ha} value=${e.model} defaultValue=${s} />
            </div>
            ${e.provider&&u`
                <div class="agent-card-meta agent-card-meta--provider">
                    <span class="agent-card-meta-label">Provider</span>
                    <${ga} value=${e.provider} defaultValue=${c} />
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
                    <button class="agent-card-btn" onClick=${async t=>{t&&t.stopPropagation();try{await oa(e.id),await ro()}catch(e){r.value=e.error?.message||e.message||`Failed`}}}>Make default</button>
                `}
                ${a.value?u`
                        <button class="agent-card-btn agent-card-btn--danger agent-card-btn--confirm" onClick=${async t=>{t&&t.stopPropagation(),o.value&&=(clearTimeout(o.value),null),a.value=!1;try{if(await aa(e.id),await ro(),e.id===N.value){let e=P.value.find(e=>e.is_default)||P.value[0]||null;e?Ht(e.id):(N.value=null,ue.value=null)}}catch(e){r.value=e.error?.message||e.message||`Delete failed`}}}>Confirm delete</button>
                        <button class="agent-card-btn" onClick=${e=>{e&&e.stopPropagation(),o.value&&=(clearTimeout(o.value),null),a.value=!1}}>Cancel</button>
                    `:u`<button class="agent-card-btn agent-card-btn--danger" onClick=${e=>{e&&e.stopPropagation(),a.value=!0,o.value=setTimeout(()=>{a.value=!1},3e3)}}>Delete</button>`}
            </div>
        </div>
    `}function ao(){let e=i(``),t=i(``),n=i(!1),a=i(null);r(()=>{q.value===`agents`&&ro()},[q.value]);let o=dt(e.value),s=(e.value||``).trim(),c=s!==``&&o!==s,l=async()=>{let r=dt(e.value);if(!r){(e.value||``).trim()===``?t.value=`Agent name is required`:t.value=`Agent name must contain at least one letter or digit`;return}let i=ut(r);if(i){t.value=i.message;return}t.value=``,n.value=!0;try{let t=await ra({name:r});t.id||console.warn(`[agents] POST /agents returned no id for agent:`,r,t),e.value=``,await ro()}catch(e){t.value=e.error?.message||e.message||`Failed to create agent`}finally{n.value=!1}};return u`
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
                        <${io} key=${e.id} agent=${e}
                                      isActive=${e.id===N.value}
                                      onEdit=${e=>{a.value=e}} />
                    `)}
            </div>

            ${a.value&&u`
                <${no}
                    agent=${a.value}
                    onClose=${()=>{a.value=null}} />
            `}
        </div>
    `}var oo=e=>k(`/agents/${e}/workspace`),so=(e,t,n)=>v(`/agents/${e}/workspace/${t}`,{content:n}),co=e=>g(`/agents/${e}/workspace/open`,{}),lo=[`personality`,`goals`,`memories`,`user`];async function uo(){if(!N.value){L.value=null;return}try{let e=await oo(N.value);L.value=e.files||e}catch(e){e.status===404||e.error?.code===`NOT_FOUND`?L.value=`unavailable`:L.value=`error`}}function fo({agentId:e,doOpen:t}){let n=i(!1),r=i(null),a=async()=>{if(!(n.value||!e)){n.value=!0,r.value=null;try{await t(e),r.value={kind:`ok`,text:`Opened`},setTimeout(()=>{r.value?.kind===`ok`&&(r.value=null)},2e3)}catch(e){let t=e?.error?.code,n=e?.error?.message||e?.message||`Failed to open workspace`,i=n;t===`NOT_CONFIGURED`?i=`Workspace dir not configured`:t===`WORKSPACE_PATH_MISSING`?i=`Workspace path is missing on disk`:t===`LAUNCHER_FAILED`&&(i=`Failed to launch file explorer`),r.value={kind:`err`,text:i,full:n}}finally{n.value=!1}}};return u`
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
    `}function po({agentId:e,filename:t,content:n}){let a=i(n||``),o=i(``),s=i(!1);return r(()=>{a.value=n||``},[n]),u`
        <div class="ws-file">
            <div class="ws-file-label">${t}</div>
            <textarea class="ws-textarea"
                      rows="6"
                      value=${a.value}
                      onInput=${e=>{a.value=e.target.value}}></textarea>
            <div class="ws-file-actions">
                <button class="ws-save" onClick=${async()=>{if(!s.value){s.value=!0,o.value=``;try{await so(e,t,a.value),o.value=`Saved`,setTimeout(()=>{o.value=``},2e3),await uo()}catch(e){o.value=`Error: `+(e.error?.message||e.message||`save failed`)}finally{s.value=!1}}}} disabled=${s.value}>
                    ${s.value?`Saving...`:`Save`}
                </button>
                ${o.value&&u`
                    <span class="ws-flash ${o.value.startsWith(`Error`)?`err`:`ok`}">
                        ${o.value}
                    </span>
                `}
            </div>
        </div>
    `}function mo(){return r(()=>{q.value===`workspace`&&uo()},[q.value,N.value]),N.value?L.value===null?u`<div class="loading-state">Loading...</div>`:L.value===`unavailable`?u`<div class="ws-notice">Workspace not configured for this agent</div>`:L.value===`error`?u`<div class="ws-notice ws-notice--error">The workspace could not be loaded. Close this view and open it again to retry.</div>`:u`
        <div>
            <${fo}
                agentId=${N.value}
                doOpen=${co} />
            ${lo.map(e=>u`
                <${po}
                    key=${e}
                    agentId=${N.value}
                    filename=${e}
                    content=${L.value[e+`.md`]||L.value[e]||``} />
            `)}
        </div>
    `:u`<div class="ws-notice">No agent selected</div>`}var ho=M.jobs;function go(){return M.getJobMutationGeneration()}function _o(e,t){M.replaceJobs(e,t)}function vo(e){M.createOptimisticJob(e)}function yo(e,t){M.confirmOptimisticJobCreate(e,t)}function bo(e){M.rollbackOptimisticJobCreate(e)}function xo(e){M.cancelOptimisticJob(e)}function So(e,t){M.confirmOptimisticJobCancel(e,t)}function Co(e){M.rollbackOptimisticJobCancel(e)}var wo=()=>k(`/jobs`),To=e=>g(`/jobs`,e),Eo=e=>d(`/jobs/${e}`),Do=0,Oo=[{label:`1m`,cron:`* * * * *`,desc:`Every minute`},{label:`5m`,cron:`*/5 * * * *`,desc:`Every 5 minutes`},{label:`15m`,cron:`*/15 * * * *`,desc:`Every 15 minutes`},{label:`30m`,cron:`*/30 * * * *`,desc:`Every 30 minutes`},{label:`1h`,cron:`0 * * * *`,desc:`Every hour`},{label:`6h`,cron:`0 */6 * * *`,desc:`Every 6 hours`},{label:`12h`,cron:`0 */12 * * *`,desc:`Every 12 hours`},{label:`1d`,cron:`0 0 * * *`,desc:`Daily at midnight`}];function ko(e){return e===`pending`||e===`active`}function Ao(e){let t=e.status||`active`;return e.terminal_reason?`${t} (${e.terminal_reason.replaceAll(`_`,` `)})`:t}function jo(e){return e.retry_count?`${e.retry_count} dispatch ${e.retry_count===1?`retry`:`retries`}`:``}function Mo(e){if(!e)return``;let t=Oo.find(t=>t.cron===e.trim());return t?t.desc:e.trim().split(/\s+/).length===5?e:`Invalid cron (need 5 fields)`}function No(e){let t=e=>String(e).padStart(2,`0`);return`${e.getFullYear()}-${t(e.getMonth()+1)}-${t(e.getDate())}T${t(e.getHours())}:${t(e.getMinutes())}`}function Po(){let e=new Date(Date.now()+5*6e4);return e.setSeconds(0,0),No(e)}function Fo(){let e=new Date;return e.setSeconds(0,0),No(e)}async function Io(){let e=go();try{let t=await wo();_o(t.jobs||t||[],e)}catch(e){console.error(`[jobs] fetch failed:`,e)}}function Lo(){let e=i(`recurring`),t=i(``),n=i(Po()),a=i(``),o=i(N.value||``),s=i(``),c=i(``),l=i(!1),d=i(!1);r(()=>{q.value===`jobs`&&Io()},[q.value]),r(()=>{o.value=N.value||``},[N.value]);let f=Mo(t.value),p=e.value===`once`?!!n.value:!!t.value.trim(),m=!!o.value&&p&&!!a.value.trim(),h=async()=>{if(!m)return;s.value=``,c.value=``,l.value=!0;let r=null;try{let i;if(e.value===`once`){let e=new Date(n.value);if(isNaN(e.getTime())){s.value=`Invalid date/time. Please select a valid date.`,l.value=!1;return}i={type:`once`,run_at:e.toISOString()}}else i={type:`recurring`,cron:t.value.trim()};let u={agent_id:o.value,schedule:i,prompt:a.value.trim()};r=`optimistic-job-`+ ++Do,vo({id:r,...u,status:`pending`,next_run_at:null,last_run_at:null});let f=await To(u);yo(r,f),r=null,t.value=``,a.value=``,d.value=!1,n.value=Po(),c.value=e.value===`once`?`Job scheduled (one-time).`:`Recurring job created.`,setTimeout(()=>{c.value=``},4e3)}catch(e){r&&bo(r);let t=e.error?.message||e.message||``;s.value=t||`Failed to create job. Check that all fields are filled and the schedule is valid.`}finally{l.value=!1}},g=async e=>{s.value=``,xo(e);try{So(e,await Eo(e))}catch(t){Co(e),t.status===409&&await Io(),s.value=t.error?.message||t.message||`Failed to cancel job`}};return u`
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
                        ${Oo.map(e=>u`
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
                           min=${Fo()}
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

            ${ho.value.length===0?u`<div class="jobs-empty">No scheduled jobs</div>`:ho.value.map(e=>u`
                    <div class="job-item">
                        <div class="job-prompt">${e.prompt||e.task||`(no prompt)`}</div>
                        <div class="job-meta">
                            <span>${Mo(e.schedule?.cron)||(e.schedule?.type===`once`?`Once at `+mr(e.schedule.run_at):JSON.stringify(e.schedule))}</span>
                            ${e.next_run_at&&u`<span>Next: ${mr(e.next_run_at)}</span>`}
                            ${e.last_run_at&&u`<span>Last run: ${mr(e.last_run_at)}</span>`}
                            ${jo(e)&&u`<span>${jo(e)}</span>`}
                            ${e.last_error&&u`<span class="job-last-error">Last error: ${e.last_error}</span>`}
                        </div>
                        <span class="tag job-status job-status-${e.status||`active`}">${Ao(e)}</span>
                        ${ko(e.status||`active`)&&!e.optimistic&&u`
                            <button class="job-cancel" onClick=${()=>g(e.id)}>Cancel</button>
                        `}
                    </div>
                `)}
        </div>
    `}var Ro=(e,t=50)=>k(`/audit?session_id=${e}&limit=${t}`),zo=50;async function Bo(e){if(!x.value){R.value=null;return}try{let t=await Ro(x.value,e);R.value=t.events||t||[]}catch{R.value=[]}}function Vo(){let e=i(zo),t=i(!1);r(()=>{q.value===`audit`&&(e.value=zo,Bo(zo))},[q.value,x.value]);let n=async()=>{t.value=!0;try{let t=e.value+zo;e.value=t,await Bo(t)}catch(e){console.error(`[AuditTab] loadMore failed:`,e)}finally{t.value=!1}};if(!x.value)return u`<div class="empty-state">No session selected</div>`;if(R.value===null)return u`<div class="loading-state">Loading...</div>`;if(R.value.length===0)return u`<div class="empty-state">No audit events</div>`;let a=R.value.length>=e.value;return u`
        <div>
            ${R.value.map((e,t)=>u`
                <div class="audit-event" key=${e.id||`audit-${e.timestamp||``}-${t}`}>
                    <span class="audit-tool">${e.tool||e.action||`unknown`}</span>
                    <span class="${e.decision===`deny`?`audit-deny`:e.decision===`error`?`audit-error`:`audit-allow`}">
                        ${e.decision===`deny`?`denied`:e.decision===`error`?`error`:`allowed`}
                    </span>
                    ${e.timestamp&&u`<span class="audit-time">${mr(e.timestamp)}</span>`}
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
    `}var Ho=50,Uo={completed:`ok`,failed:`fail`,cancelled:`off`,running:`busy`,queued:`idle`},Wo={user:`user`,scheduled:`scheduled`,subagent:`subagent`,dm:`dm`,notification:`notif`,telegram:`telegram`},Go={chat:`chat`,dm:`dm`,subagent:`sub`,job:`job`,notification:`notif`,telegram:`tg`};function Ko(e){if(e==null)return`--`;if(e<1e3)return e+`ms`;if(e<6e4)return(e/1e3).toFixed(1)+`s`;let t=Math.floor(e/6e4),n=Math.round(e%6e4/1e3);return t+`m`+(n>0?n+`s`:``)}function qo(e){return e==null?`--`:e>=1e4?(e/1e3).toFixed(0)+`k`:e>=1e3?(e/1e3).toFixed(1)+`k`:String(e)}function Jo(e){if(!e)return``;let t=Date.now()-new Date(e).getTime();if(t<0)return`just now`;let n=Math.floor(t/1e3);if(n<60)return n+`s ago`;let r=Math.floor(n/60);if(r<60)return r+`m ago`;let i=Math.floor(r/60);return i<24?i+`h ago`:Math.floor(i/24)+`d ago`}function Yo(){let e=i([]),t=i(!1),n=i(``),a=async()=>{if(!N.value){e.value=[];return}t.value=!0,n.value=``;try{let t=await st(N.value,Ho);e.value=t.runs||[]}catch(t){console.error(`[RunsTab] fetch failed:`,t),n.value=t.error?.message||t.message||`Failed to load runs`,e.value=[]}finally{t.value=!1}};return r(()=>{q.value===`runs`&&a()},[q.value,N.value,qe.value]),N.value?t.value&&e.value.length===0?u`<div class="loading-state">Loading runs...</div>`:n.value?u`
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
                    <${vn} />
                </button>
            </div>
            <div class="runs-tab-list">
                ${e.value.map(e=>u`
                    <div class="runs-tab-row runs-tab-row--${e.status||`unknown`}"
                         key=${e.run_id}
                         role="button" tabindex="0"
                         onClick=${()=>e.session_id&&G(e.session_id)}
                         onKeyDown=${t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),e.session_id&&G(e.session_id))}}
                         title=${`Run `+e.run_id.slice(0,8)+` | Session `+(e.session_id||``).slice(0,8)}>
                        <div class="runs-tab-row-top">
                            <span class="lamp lamp--${Uo[e.status]||`idle`}" aria-hidden="true"></span>
                            <span class="runs-tab-status">${e.status||`unknown`}</span>
                            <span class="runs-tab-trigger runs-tab-trigger--${e.trigger||`user`}">
                                ${Wo[e.trigger]||e.trigger||`user`}
                            </span>
                            <span class="runs-tab-session-type">
                                ${Go[e.session_type]||e.session_type||``}
                            </span>
                            <span class="runs-tab-time">${Jo(e.ts)}</span>
                        </div>
                        <div class="runs-tab-row-bottom">
                            <span class="runs-tab-duration">${Ko(e.duration_ms)}</span>
                            <span class="runs-tab-tools">${e.tool_call_count==null?``:e.tool_call_count+` tools`}</span>
                            <span class="runs-tab-tokens">
                                ${e.usage?qo(e.usage.prompt_tokens)+` in / `+qo(e.usage.completion_tokens)+` out`+(typeof e.usage.reasoning_tokens==`number`&&e.usage.reasoning_tokens>0?` (+`+qo(e.usage.reasoning_tokens)+` reasoning)`:``)+(typeof e.usage.cache_read_input_tokens==`number`&&e.usage.cache_read_input_tokens>0?` (`+qo(e.usage.cache_read_input_tokens)+` cached)`:``):``}
                            </span>
                        </div>
                    </div>
                `)}
            </div>
        </div>
    `:u`<div class="runs-tab-empty">No agent selected</div>`}function Xo(e,t=50,n=null){let r=`/agents/${e}/timeline?limit=${t}`;return n&&(r+=`&before=${encodeURIComponent(n)}`),k(r)}var Zo=50,Qo={run_started:`started`,run_completed:`completed`,run_failed:`failed`,run_cancelled:`cancelled`,run_ended:`ended`,tool_call:`tool`,message_received:`message`,message_sent:`sent`,marker:`marker`},$o={chat:`chat`,dm:`dm`,subagent:`sub`,job:`job`,notification:`notif`,telegram:`tg`,episodic:`epis`};function es(e){if(!e)return``;let t=Date.now()-new Date(e).getTime();if(t<0)return`just now`;let n=Math.floor(t/1e3);if(n<60)return n+`s ago`;let r=Math.floor(n/60);if(r<60)return r+`m ago`;let i=Math.floor(r/60);return i<24?i+`h ago`:Math.floor(i/24)+`d ago`}function ts(e){return e?new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}):``}function ns(e){if(!e)return``;let t=new Date(e),n=new Date,r=new Date;return r.setDate(r.getDate()-1),t.toDateString()===n.toDateString()?`Today`:t.toDateString()===r.toDateString()?`Yesterday`:t.toLocaleDateString([],{weekday:`short`,month:`short`,day:`numeric`})}function rs(){let e=i([]),t=i(!1),n=i(!1),a=i(``),o=i(!1),s=i(null),c=async(r=!1)=>{if(!N.value){e.value=[];return}r?n.value=!0:t.value=!0,a.value=``;try{let t=r?s.value:null,n=await Xo(N.value,Zo,t),i=n.events||[];r?e.value=[...e.value,...i]:e.value=i,o.value=n.pagination?.has_more||!1,s.value=n.pagination?.next_before||null}catch(t){console.error(`[TimelineTab] fetch failed:`,t),a.value=t.error?.message||t.message||`Failed to load timeline`,r||(e.value=[])}finally{t.value=!1,n.value=!1}};if(r(()=>{q.value===`timeline`&&c(!1)},[q.value,N.value]),!N.value)return u`<div class="tl-empty">No agent selected</div>`;if(t.value&&e.value.length===0)return u`<div class="loading-state">Loading timeline...</div>`;if(a.value)return u`
            <div>
                <div class="tl-error">${a.value}</div>
                <button class="btn btn-quiet tl-retry" type="button" onClick=${()=>c(!1)}>Retry</button>
            </div>
        `;if(e.value.length===0)return u`<div class="tl-empty">No activity yet</div>`;let l=new Set;{let t=``;for(let n of e.value){let e=ns(n.timestamp);e!==t&&(l.add(n),t=e)}}return u`
        <div class="tl-tab">
            <div class="tl-header">
                <span class="tl-count">${e.value.length} event${e.value.length===1?``:`s`}</span>
                <button class="icon-btn tl-refresh" type="button" onClick=${()=>c(!1)}
                        disabled=${t.value} title="Refresh" aria-label="Refresh timeline">
                    <${vn} />
                </button>
            </div>
            <div class="tl-list">
                ${e.value.map((e,t)=>{let n=ns(e.timestamp),r=l.has(e),i=e.event_type===`tool_call`,a=e.event_type===`run_started`||e.event_type===`run_completed`||e.event_type===`run_failed`||e.event_type===`run_cancelled`||e.event_type===`run_ended`,o=e.metadata?.tool_name,s=e.event_type+`-`+e.timestamp+`-`+(e.run_id||``)+`-`+t+(o?`-`+o:``);return u`
                        ${r&&u`
                            <div class="tl-date-group" key=${`g-`+n}>${n}</div>
                        `}
                        <div class="tl-event tl-event--${e.event_type}${i?` tl-event--indent`:``}${a?` tl-event--run`:``}"
                             key=${s}
                             role="button" tabindex="0"
                             onClick=${()=>G(e.session_id)}
                             onKeyDown=${t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),G(e.session_id))}}
                             title=${`Session `+(e.session_id||``).slice(0,8)+(e.run_id?` | Run `+e.run_id.slice(0,8):``)}>
                            <span class="tl-time">${ts(e.timestamp)}</span>
                            <span class="tl-icon tl-icon--${e.event_type}" aria-hidden="true"></span>
                            <span class="tl-session-badge tl-session-badge--${e.session_type||`chat`}">
                                ${$o[e.session_type]||e.session_type||`chat`}
                            </span>
                            <span class="tl-event-label">${Qo[e.event_type]||e.event_type}</span>
                            <span class="tl-ago">${es(e.timestamp)}</span>
                        </div>
                        ${e.summary&&u`
                            <div class="tl-summary${i?` tl-summary--indent`:``}"
                                 onClick=${()=>G(e.session_id)}>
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
    `}var Q=[{id:`workspace`,label:`Workspace`},{id:`timeline`,label:`Timeline`},{id:`runs`,label:`Runs`},{id:`audit`,label:`Audit`},{id:`agents`,label:`Agents`},{id:`jobs`,label:`Jobs`}];function is({tab:e}){return e===`agents`?u`<${ao} />`:e===`workspace`?u`<${mo} />`:e===`runs`?u`<${Yo} />`:e===`jobs`?u`<${Lo} />`:e===`audit`?u`<${Vo} />`:e===`timeline`?u`<${rs} />`:null}function as(){let e=K.value;K.value=null;let t=e=>e&&e.getClientRects().length>0,n=Array.from(document.querySelectorAll(`[data-opens-view="${e}"]`)).find(t)||[document.querySelector(`.topbar [aria-controls="sidebar"]`)].find(t);n&&n.focus({preventScroll:!0})}function os(e){e.key!==`Escape`||e.isComposing||e.target.closest(`textarea, input, select, [contenteditable="true"]`)||(e.stopPropagation(),as())}function ss(e){K.value!==e&&tr(e)}function cs(e){let t=Q.findIndex(t=>`panel-tab-`+t.id===e.target.id),n=t>=0?t:Q.findIndex(e=>e.id===q.value),r=-1;if(e.key===`ArrowRight`?r=(n+1)%Q.length:e.key===`ArrowLeft`?r=(n-1+Q.length)%Q.length:e.key===`Home`?r=0:e.key===`End`&&(r=Q.length-1),r<0)return;e.preventDefault(),ss(Q[r].id);let i=document.getElementById(`panel-tab-`+Q[r].id);i&&i.focus()}function ls(){if(!K.value)return null;let e=q.value;return u`
        <aside id="panel" class="open" aria-label="Inspector"
               onKeyDown=${os}>
            <div class="panel-header">
                <div class="panel-tabs" role="tablist" aria-label="Inspector views"
                     onKeyDown=${cs}>
                    ${Q.map(t=>u`
                        <button class="panel-tab ${e===t.id?`active`:``}" type="button"
                                key=${t.id}
                                role="tab"
                                id=${`panel-tab-`+t.id}
                                aria-selected=${e===t.id}
                                aria-controls="panel-body"
                                tabindex=${e===t.id?0:-1}
                                onClick=${()=>ss(t.id)}>${t.label}</button>
                    `)}
                </div>
                <button class="icon-btn panel-close-btn" type="button"
                        title="Close inspector" aria-label="Close inspector"
                        onClick=${as}><${en} /></button>
            </div>
            <div class="panel-body" id="panel-body" role="tabpanel"
                 aria-labelledby=${`panel-tab-`+e}>
                <${is} tab=${e} />
            </div>
        </aside>
    `}var us=()=>k(`/auth/keys`),ds=(e,t)=>v(`/auth/keys`,{provider:e,key:t}),fs=e=>d(`/auth/keys/${e}`);function ps(e,t){let n=e;for(let e of t){if(n==null)return;n=n[e]}return n}function ms(e,t,n){let r=e;for(let e=0;e<t.length-1;e+=1)r[t[e]]=r[t[e]]||{},r=r[t[e]];r[t[t.length-1]]=n}var hs=e=>e==null?``:String(e),$={int:{init:hs,delta:(e,t)=>{let n=parseInt(e,10);return!isNaN(n)&&n!==t?n:void 0}},float:{init:hs,delta:(e,t)=>{let n=parseFloat(e);return!isNaN(n)&&n!==t?n:void 0}},choice:e=>({init:t=>t||e,delta:(e,t)=>e&&e!==(t||``)?e:void 0}),text:{init:e=>e||``,delta:(e,t)=>e===(t||``)?void 0:e},required:{init:e=>e||``,delta:(e,t)=>{let n=e.trim();return n&&n!==(t||``)?n:void 0}},bool:e=>({init:t=>t??e,delta:(e,t)=>e===t?void 0:e}),toggled:e=>({init:t=>t==null?e:!!t,delta:(t,n)=>t!==(n==null?e:!!n)&&t!==!!n?t:void 0})},gs={init:hs,delta:(e,t)=>{let n=parseInt(e,10);return e!==``&&!isNaN(n)&&n!==t?n:void 0}},_s=[{key:`model`,section:`models`,path:[`model`],...$.required},{key:`provider`,section:`models`,path:[`provider`],...$.required},{key:`summaryModel`,section:`summaries`,path:[`context`,`summary_model`],...$.text},{key:`summaryProvider`,section:`summaries`,path:[`context`,`summary_provider`],...$.text},{key:`anthropicThinking`,section:`reasoning`,path:[`llm`,`anthropic`,`thinking_budget_tokens`],...gs},{key:`anthropicCache`,section:`reasoning`,path:[`llm`,`anthropic`,`prompt_cache_enabled`],...$.toggled(!0)},{key:`openaiEffort`,section:`reasoning`,path:[`llm`,`openai`,`reasoning_effort`],...$.text},{key:`geminiThinking`,section:`reasoning`,path:[`llm`,`gemini`,`thinking_budget`],...gs},{key:`geminiCache`,section:`reasoning`,path:[`llm`,`gemini`,`cache_enabled`],...$.toggled(!0)},{key:`geminiCacheTtl`,section:`reasoning`,path:[`llm`,`gemini`,`cache_ttl_seconds`],...gs},{key:`strategy`,section:`context`,path:[`context`,`strategy`],...$.choice(`truncate`)},{key:`maxInputTokens`,section:`context`,path:[`context`,`max_input_tokens`],...$.int},{key:`compactTrigger`,section:`context`,path:[`context`,`compact_trigger_pct`],...$.float},{key:`compactRetain`,section:`context`,path:[`context`,`compact_retain_pct`],...$.float},{key:`shellPolicy`,section:`tools`,path:[`tools`,`shell_policy`],...$.choice(`sandboxed`)},{key:`sandboxRoot`,section:`tools`,path:[`tools`,`sandbox_root`],...$.text},{key:`toolTimeout`,section:`tools`,path:[`tools`,`timeout_secs`],...$.int},{key:`maxOutputBytes`,section:`tools`,path:[`tools`,`max_output_bytes`],...$.int},{key:`maxMessages`,section:`sessions`,path:[`session`,`max_messages`],...$.int},{key:`maxContextTokens`,section:`sessions`,path:[`session`,`max_context_tokens`],...$.int},{key:`idleTimeout`,section:`sessions`,path:[`session`,`idle_timeout_secs`],...$.int},{key:`autoArchive`,section:`sessions`,path:[`session`,`auto_archive`],...$.bool(!0)},{key:`archiveTtl`,section:`sessions`,path:[`session`,`archive_ttl_secs`],...$.int}];function vs(e){let t={};for(let n of _s)t[n.key]=n.init(ps(e||{},n.path));return t}function ys(e,t){let n={},r=[],i=[];for(let a of _s){let o=a.delta(e[a.key],ps(t||{},a.path));o!==void 0&&(ms(n,a.path,o),r.push(a.key),i.includes(a.section)||i.push(a.section))}return{body:n,changed:r,sections:i}}function bs(e){let t={},n=t=>e[t]===``?NaN:Number(e[t]),r=n(`maxInputTokens`);if(r<=0&&(t.maxInputTokens=`Must be greater than 0.`),e.strategy===`compact`){let r=n(`compactTrigger`),i=n(`compactRetain`);(r<.5||r>.95)&&(t.compactTrigger=`Must be between 0.50 and 0.95.`),i<.2||i>.6?t.compactRetain=`Must be between 0.20 and 0.60.`:!isNaN(r)&&i>r-.1+1e-9&&(t.compactRetain=`Must be at least 0.10 below the trigger (${e.compactTrigger}).`)}let i=n(`maxContextTokens`);!isNaN(r)&&i<r&&(t.maxContextTokens=`Must be at least the context input budget (${r.toLocaleString()}).`),n(`toolTimeout`)<=0&&(t.toolTimeout=`Must be greater than 0.`),n(`geminiCacheTtl`)<=0&&(t.geminiCacheTtl=`Must be greater than 0.`);let a=(e.summaryModel||``).trim()!==``,o=(e.summaryProvider||``)!==``;return a&&!o&&(t.summaryProvider=`Choose a provider for the summary model.`),o&&!a&&(t.summaryModel=`Name a model for the summary provider.`),t}function xs(e,t,n){let r=!!e&&!e.ok,i=!!t&&!t.ok,a=[...e?.reasons||[],...t?.reasons||[]];return r&&i?{title:`Not saved.`,items:a}:r?{title:t?`Debug mode saved. Server settings not saved.`:`Not saved.`,items:a}:i?{title:e?`Server settings saved. Debug mode not saved.`:`Debug mode not saved.`,items:a}:e&&!n?{title:`Saved, but not read back.`,items:[`The stored values could not be read from the server, so the fields you changed still show as unsaved. Saving again is harmless and reads them again.`]}:null}var Ss=[`openai`,`anthropic`,`openrouter`,`gemini`],Cs=[{id:`keys`,label:`API keys`,lead:`One key per provider. A key is stored when you save its row, and every run after that uses it, Telegram-triggered runs included.`},{id:`models`,label:`Models`,lead:`What agents run on unless they set their own in Agent settings.`},{id:`summaries`,label:`Summaries`,lead:`${Ma} Agents can override both in Agent settings.`,group:!0},{id:`reasoning`,label:`Reasoning`,title:`Reasoning and caching`,lead:`Defaults for each provider. ${ja(`block`)}`},{id:`context`,label:`Context`,lead:`How conversation history is fitted into the model’s context window.`},{id:`tools`,label:`Tools`,lead:`How tools run, for every agent.`},{id:`sessions`,label:`Sessions`,lead:`Not enforced yet. The server stores these values but nothing reads them, so no session is capped, archived or deleted because of them.`},{id:`diagnostics`,label:`Diagnostics`,lead:`What the server is running, and what it records.`}],ws=(e,t)=>e.error?.message||e.message||t;function Ts({keys:e,failed:t,defaultProvider:n,onChanged:r}){let a=i(null),o=i(null),s=i(``),c=i(!1),l=i({provider:null,text:``}),d=e=>{requestAnimationFrame(()=>{let t=document.getElementById(e);t&&t.focus()})},f=e=>d(`key-action-${e}`),p=e=>{a.value=e,o.value=null,s.value=``,l.value={provider:null,text:``},d(`key-input-${e}`)},m=e=>{a.value=null,s.value=``,f(e)},h=async e=>{let t=s.value.trim();if(t){c.value=!0,l.value={provider:null,text:``};try{await ds(e,t),await r(),m(e)}catch(t){l.value={provider:e,text:ws(t,`The key was not saved.`)}}finally{c.value=!1}}},g=async e=>{c.value=!0,l.value={provider:null,text:``};try{await fs(e),await r(),o.value=null,f(e)}catch(t){l.value={provider:e,text:ws(t,`The key was not removed.`)}}finally{c.value=!1}};return u`
        ${t&&u`
            <p class="sf-warn sf-warn--block" role="alert">
                The stored keys could not be read, so the list below may be out of date.
                <button class="link-btn" type="button" onClick=${r}>Try again</button>
            </p>
        `}
        <ul class="key-list">
            ${Ss.map(t=>{let r=e.find(e=>e.provider===t),i=!!r?.configured,_=i&&r.source===`secrets`,v=fa(t);return u`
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
    `}function Es(e,t){let n=e.llm_providers&&e.llm_providers.length>0?e.llm_providers:Ss;return(t&&!n.includes(t)?[...n,t]:n).map(e=>u`<option value=${e} key=${e}>${fa(e)}</option>`)}function Ds({open:e,section:t=`keys`,onClose:n}){let a=i(t),o=i(vs({})),c=i(!1),l=i([]),d=i(!1),f=i(!1),p=i(``),m=i(null),h=s(0),g=async()=>{try{let e=await us();l.value=e.keys||[],d.value=!1}catch(e){console.error(`[auth] list keys failed:`,e),d.value=!0}},_=()=>{let e=P.value.find(e=>e.id===N.value);return!!(e&&e.debug_mode)},v=()=>{o.value=vs(I.value),c.value=_()};if(r(()=>{e&&(h.current+=1,f.value=!1,a.value=Cs.some(e=>e.id===t)?t:`keys`,p.value=``,m.value=null,v(),g())},[e]),!e)return null;let y=I.value,b=y.tools||{},x=y.logging||{},S=y.llm||{},C=o.value,w=e=>t=>{o.value={...o.value,[e]:t},p.value=``},T=ys(C,y),E=bs(C),D=P.value.find(e=>e.id===N.value),O=D?ba(D.debug_mode,c.value):{},ee=Object.keys(O).length>0,k=e=>T.changed.includes(e),te=T.changed.length+ +!!ee,ne=ee&&!T.sections.includes(`diagnostics`)?[...T.sections,`diagnostics`]:T.sections,re=async()=>{f.value=!0,p.value=``;let e=C,t=vs(y),n=h.current,r=()=>h.current!==n,i=null,a=null,s=!0;if(T.changed.length>0){try{await ht(T.body),i={ok:!0,reasons:[]}}catch(e){i={ok:!1,reasons:Array.isArray(e.errors)&&e.errors.length>0?e.errors:[e.message||`The server did not accept the request.`]}}if(i.ok&&(s=await gt(),s)){let n=vs(I.value),i=r()?t:e,a={...o.value};for(let e of T.changed)a[e]===i[e]&&(a[e]=n[e]);o.value=a}}if(ee){try{await ia(D.id,O),a={ok:!0,reasons:[]}}catch(e){a={ok:!1,reasons:[ws(e,`The server did not accept the request.`)]}}if(a.ok)try{let e=await na();if(!e||!Array.isArray(e.agents))throw Error(`no agent list`);Ue(e.agents)}catch(e){console.error(`[agents] refresh after debug save failed:`,e),Ue(P.value.map(e=>e.id===D.id?{...e,...O}:e))}}if(r()){a?.ok&&N.value===D.id&&c.value===!O.debug_mode&&(c.value=!!O.debug_mode);return}f.value=!1;let l=xs(i,a,s);m.value=l,!l&&(p.value=`Saved. Applies from the next run.`,ys(o.value,I.value).changed.length+Object.keys(ba(_(),c.value)).length===0&&Ha(`settings`))},A=e=>!d.value&&l.value.length>0&&Ss.includes(e)&&!l.value.find(t=>t.provider===e)?.configured,ie=(e,t)=>u`
        No ${fa(e)} key is stored, so ${t} will fail.
        ${` `}<button class="link-btn" type="button" onClick=${()=>{a.value=`keys`}}>Add a key</button>
    `,ae=b.enabled||y.enabled_tools||[],oe=[{value:`truncate`,label:`Truncate`,desc:`Drop the oldest messages to fit the budget.`},{value:`compact`,label:`Compact`,desc:`Summarise older history and keep recent messages word for word.`}];oe.some(e=>e.value===C.strategy)||oe.push({value:C.strategy,label:C.strategy,desc:`The current value, set outside this dialog.`});let se=[{value:`sandboxed`,label:`Sandboxed`,desc:`Keeps the shell in the project root and, on Linux, under Landlock.`},{value:`unrestricted`,label:`Unrestricted`,desc:`Removes both limits, for every agent.`}];se.some(e=>e.value===C.shellPolicy)||se.push({value:C.shellPolicy,label:C.shellPolicy,desc:`The current value, set outside this dialog.`});let ce=u`
        <datalist id="model-suggestions">
            ${ca.map(e=>u`<option value=${e} key=${e}></option>`)}
        </datalist>
    `,le={keys:()=>u`
            <${Ts} keys=${l.value} failed=${d.value}
                        defaultProvider=${y.provider} onChanged=${g} />
        `,models:()=>u`
            <${X} id="set-provider" label="Provider" changed=${k(`provider`)}
                      warn=${A(C.provider)&&ie(C.provider,`runs on it`)}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${C.provider}
                            onChange=${e=>w(`provider`)(e.target.value)}>
                        ${Es(y,C.provider)}
                    </select>
                `}
            <//>
            <${X} id="set-model" label="Model" changed=${k(`model`)}
                      hint="Any model id the provider accepts, for example claude-sonnet-4-6."
                      below=${C.model.trim()&&u`
                          <p class="sf-readback"><${ma} modelId=${C.model.trim()} /></p>
                      `}>
                ${e=>u`
                    <input ...${e} class="settings-input sf-mono" type="text"
                           list="model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder=${y.model||`model id`}
                           value=${C.model}
                           onInput=${e=>w(`model`)(e.target.value)} />
                    ${ce}
                `}
            <//>
        `,summaries:()=>u`
            <${X} id="set-summary-provider" label="Provider"
                      changed=${k(`summaryProvider`)}
                      warn=${E.summaryProvider||A(C.summaryProvider)&&ie(C.summaryProvider,`summaries`)}>
                ${e=>u`
                    <select ...${e} class="settings-select" value=${C.summaryProvider}
                            onChange=${e=>w(`summaryProvider`)(e.target.value)}>
                        <option value="">Same as the agent</option>
                        ${Es(y,C.summaryProvider)}
                    </select>
                `}
            <//>
            <${X} id="set-summary-model" label="Model"
                      changed=${k(`summaryModel`)} warn=${E.summaryModel}
                      below=${C.summaryModel.trim()&&u`
                          <p class="sf-readback"><${ma} modelId=${C.summaryModel.trim()} /></p>
                      `}>
                ${e=>u`
                    <input ...${e} class="settings-input sf-mono" type="text"
                           list="model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder="Same as the agent"
                           value=${C.summaryModel}
                           onInput=${e=>w(`summaryModel`)(e.target.value)} />
                    ${ce}
                `}
            <//>
        `,reasoning:()=>u`
            <${Ua} title="Anthropic">
                <${X} id="set-anthropic-thinking" label="Thinking budget"
                          changed=${k(`anthropicThinking`)}
                          hint="Extended-thinking budget. 0 turns it off; blank keeps the current value.">
                    ${e=>u`
                        <${Z} attrs=${e} unit="tokens" min="0" step="1024"
                            placeholder=${S.anthropic?.thinking_budget_tokens==null?`unset`:String(S.anthropic.thinking_budget_tokens)}
                            value=${C.anthropicThinking} onInput=${w(`anthropicThinking`)} />
                    `}
                <//>
                <${X} id="set-anthropic-cache" label="Prompt cache"
                          changed=${k(`anthropicCache`)}
                          hint="Caches the stable request prefix for 5 minutes.">
                    ${e=>u`<${Wa} attrs=${e} checked=${C.anthropicCache} onChange=${w(`anthropicCache`)} />`}
                <//>
            <//>

            <${Ua} title="OpenAI and OpenRouter">
                <${X} id="set-openai-effort" label="Reasoning effort"
                          changed=${k(`openaiEffort`)}
                          hint="Reasoning models only (o-series, GPT-5, Grok); dropped on any other model.">
                    ${e=>u`
                        <select ...${e} class="settings-select sf-select--short" value=${C.openaiEffort}
                                onChange=${e=>w(`openaiEffort`)(e.target.value)}>
                            <option value="">No override</option>
                            <option value="minimal">Minimal</option>
                            <option value="low">Low</option>
                            <option value="medium">Medium</option>
                            <option value="high">High</option>
                        </select>
                    `}
                <//>
            <//>

            <${Ua} title="Gemini">
                <${X} id="set-gemini-thinking" label="Thinking budget"
                          changed=${k(`geminiThinking`)}
                          hint="Extended-thinking budget. 0 turns it off; blank keeps the current value.">
                    ${e=>u`
                        <${Z} attrs=${e} unit="tokens" min="0" step="1024"
                            placeholder=${S.gemini?.thinking_budget==null?`unset`:String(S.gemini.thinking_budget)}
                            value=${C.geminiThinking} onInput=${w(`geminiThinking`)} />
                    `}
                <//>
                <${X} id="set-gemini-cache" label="Context cache"
                          changed=${k(`geminiCache`)}
                          hint="Needs a 32k-token prefix; below that Gemini ignores it.">
                    ${e=>u`<${Wa} attrs=${e} checked=${C.geminiCache} onChange=${w(`geminiCache`)} />`}
                <//>
                <${X} id="set-gemini-ttl" label="Cache lifetime"
                          changed=${k(`geminiCacheTtl`)} warn=${E.geminiCacheTtl}
                          hint="How long Gemini keeps a cached prefix. Must be greater than 0.">
                    ${e=>u`
                        <${Z} attrs=${e} unit="seconds" note=${qa(C.geminiCacheTtl)}
                            min="1" step="60"
                            placeholder=${S.gemini?.cache_ttl_seconds==null?`300`:String(S.gemini.cache_ttl_seconds)}
                            value=${C.geminiCacheTtl} onInput=${w(`geminiCacheTtl`)} />
                    `}
                <//>
            <//>
        `,context:()=>u`
            <${X} id="set-strategy" label="When history is too long" group
                      changed=${k(`strategy`)}>
                ${e=>u`
                    <${Ga} attrs=${e} name="set-strategy" value=${C.strategy}
                               options=${oe} onChange=${w(`strategy`)} />
                `}
            <//>
            <${X} id="set-max-input" label="Input budget"
                      changed=${k(`maxInputTokens`)} warn=${E.maxInputTokens}
                      hint="Tokens per request. Set it to your model\u2019s context window.">
                ${e=>u`
                    <${Z} attrs=${e} unit="tokens" size="lg" min="1" step="1000"
                        value=${C.maxInputTokens} onInput=${w(`maxInputTokens`)} />
                `}
            <//>
            ${C.strategy===`compact`&&u`
                <${X} id="set-compact-trigger" label="Compact at"
                          changed=${k(`compactTrigger`)} warn=${E.compactTrigger}
                          hint="Compact once history fills this share of the budget. 0.50 to 0.95.">
                    ${e=>u`
                        <${Z} attrs=${e} unit="of the budget" size="sm"
                            min="0.50" max="0.95" step="0.05"
                            value=${C.compactTrigger} onInput=${w(`compactTrigger`)} />
                    `}
                <//>
                <${X} id="set-compact-retain" label="Keep afterwards"
                          changed=${k(`compactRetain`)} warn=${E.compactRetain}
                          hint="Recent history kept word for word. 0.20 to 0.60, and at least 0.10 below the trigger.">
                    ${e=>u`
                        <${Z} attrs=${e} unit="of the budget" size="sm"
                            min="0.20" max="0.60" step="0.05"
                            value=${C.compactRetain} onInput=${w(`compactRetain`)} />
                    `}
                <//>
            `}
        `,tools:()=>u`
            <${X} id="set-shell-policy" label="Shell" group
                      changed=${k(`shellPolicy`)}
                      warn=${C.shellPolicy===`unrestricted`&&`Every agent’s shell can reach the whole machine.`}>
                ${e=>u`
                    <${Ga} attrs=${e} name="set-shell-policy" value=${C.shellPolicy}
                               options=${se} onChange=${w(`shellPolicy`)} />
                `}
            <//>
            <${X} id="set-sandbox-root" label="Sandbox root"
                      changed=${k(`sandboxRoot`)}
                      hint="Gateway runs are rooted at the project root, not here. A path that doesn\u2019t exist makes runs fail.">
                ${e=>u`
                    <input ...${e} class="settings-input sf-mono" type="text" spellcheck="false"
                           placeholder="."
                           value=${C.sandboxRoot}
                           onInput=${e=>w(`sandboxRoot`)(e.target.value)} />
                `}
            <//>
            <div class="sf">
                <span class="sf-label">Enabled tools</span>
                <div class="sf-body">
                    ${ae.length===0?u`<p class="sf-static">None reported.</p>`:u`
                            <ul class="sf-tags" aria-label=${`${ae.length} enabled tools`}>
                                ${ae.map(e=>u`<li class="tag sf-mono" key=${e}>${e}</li>`)}
                            </ul>
                        `}
                </div>
            </div>

            <!-- #112: both are validated and stored, and no tool reads them.
                 Saying so in one place beats two rows that look live. -->
            <${Ua} title="Not enforced yet"
                      note="The server stores these two values but no tool reads them, so setting them has no effect.">
                <${X} id="set-tool-timeout" label="Tool timeout"
                          changed=${k(`toolTimeout`)} warn=${E.toolTimeout}>
                    ${e=>u`
                        <${Z} attrs=${e} unit="seconds" note=${qa(C.toolTimeout)} min="1"
                            value=${C.toolTimeout} onInput=${w(`toolTimeout`)} />
                    `}
                <//>
                <${X} id="set-max-output" label="Output limit" changed=${k(`maxOutputBytes`)}>
                    ${e=>u`
                        <${Z} attrs=${e} unit="bytes" size="lg" min="1"
                            value=${C.maxOutputBytes} onInput=${w(`maxOutputBytes`)} />
                    `}
                <//>
            <//>
        `,sessions:()=>u`
            <${X} id="set-max-messages" label="Message limit" changed=${k(`maxMessages`)}>
                ${e=>u`
                    <${Z} attrs=${e} unit="messages" min="1"
                        value=${C.maxMessages} onInput=${w(`maxMessages`)} />
                `}
            <//>
            <${X} id="set-max-context" label="Context limit"
                      changed=${k(`maxContextTokens`)} warn=${E.maxContextTokens}
                      hint="At least the input budget under Context.">
                ${e=>u`
                    <${Z} attrs=${e} unit="tokens" size="lg" min="1" step="1000"
                        value=${C.maxContextTokens} onInput=${w(`maxContextTokens`)} />
                `}
            <//>
            <${X} id="set-idle-timeout" label="Idle timeout" changed=${k(`idleTimeout`)}>
                ${e=>u`
                    <${Z} attrs=${e} unit="seconds" note=${qa(C.idleTimeout)} min="0"
                        value=${C.idleTimeout} onInput=${w(`idleTimeout`)} />
                `}
            <//>
            <${X} id="set-auto-archive" label="Auto-archive" changed=${k(`autoArchive`)}>
                ${e=>u`<${Wa} attrs=${e} checked=${C.autoArchive} onChange=${w(`autoArchive`)} />`}
            <//>
            <${X} id="set-archive-ttl" label="Archive TTL" changed=${k(`archiveTtl`)}>
                ${e=>u`
                    <${Z} attrs=${e} unit="seconds" note=${qa(C.archiveTtl)} min="0"
                        value=${C.archiveTtl} onInput=${w(`archiveTtl`)} />
                `}
            <//>
        `,diagnostics:()=>u`
            <!-- Debug mode is the agent's, not the server's (#1003): it goes
                 to PUT /agents/{id}. It is kept here as well because this is
                 where an operator looks first for "show me the context". -->
            <${Ua} title="Context inspection">
                <${X} id="set-debug"
                          label=${D?`Debug mode for ${D.name}`:`Debug mode`}
                          changed=${ee}
                          hint=${D?`${Aa} For the selected agent only; the same switch is in Agent settings.`:`Select an agent first. Debug mode is set per agent.`}>
                    ${e=>u`
                        <${Wa} attrs=${e} checked=${c.value} disabled=${!D}
                                   onChange=${e=>{c.value=e,p.value=``}} />
                    `}
                <//>
            <//>

            <${Ua} title="Logging" note=${u`Read here, changed in <code>alms.toml</code>. Restart the server afterwards.`}>
                <${Ka} rows=${[[`File logging`,x.file_enabled==null?`Unknown`:x.file_enabled?`On`:`Off`],[`Level`,x.file_level||`Unknown`],[`Rotation`,x.rotation||`Unknown`],[`Directory`,x.log_dir||`data/logs/ (the default)`]]} />
            <//>

            <${Ua} title="Server">
                <${Ka} rows=${[[`Version`,y.version||`Unknown`],[`Base URL`,y.base_url||`Unknown`],[`Default posture`,y.posture||`Unknown`],[`Stream timeout`,`${y.stream_chunk_timeout_secs||180} seconds`],[`Reference`,u`<code>docs/config.md</code>`]]} />
            <//>
        `};return u`
        <${Ba}
            name="settings"
            title="Settings"
            lead=${u`
                Changes apply from the next run. Telegram-triggered runs take only the API keys from here; the rest they always read from <code>alms.toml</code> and the environment.
            `}
            sections=${Cs}
            active=${a.value}
            onSelect=${e=>{a.value=e}}
            unsaved=${ne}
            onClose=${n}
            footer=${u`
                <${Va} count=${te} saving=${f.value} saved=${p.value}
                            error=${m.value} onSave=${re} onClose=${n} />
            `}>
            ${(le[a.value]||le.keys)()}
        <//>
    `}function Os({sessionId:e,onOpenSettings:t}){let n=Ce(e);return n?u`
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
                <${en} />
            </button>
        </div>
    `:null}var ks=`openrouter`;function As(e){let t=e&&e.keys;return Array.isArray(t)?t.some(e=>e&&e.configured===!0&&Ss.includes(e.provider)):!1}var js=`https://openrouter.ai/keys`;function Ms({onSaved:e,onSkip:t}){let n=i(``),a=i(``),o=i(!1),c=s(null);return r(()=>{c.current?.focus()},[]),u`
        <form class="onboard-card" onSubmit=${async t=>{t.preventDefault();let r=n.value.trim();if(r){o.value=!0,a.value=``;try{await ds(ks,r),n.value=``,e()}catch(e){a.value=e.error?.message||e.message||`Failed to save key`}finally{o.value=!1}}}}>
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
                    <a href=${js} target="_blank" rel="noopener noreferrer">Get a key</a>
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
    `}function Ns({stepLabel:e,keySaved:t}){let n=i(``),a=i(``),o=i(!1),c=s(null);return r(()=>{c.current?.focus()},[]),u`
        <form class="onboard-card" onSubmit=${async e=>{e.preventDefault();let t=n.value.trim();if(t){if(!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?$/.test(t)){a.value=`Invalid name: letters, digits, hyphens only (1-64 chars, no trailing hyphen)`;return}o.value=!0,a.value=``;try{let e=await ra({name:t,is_default:!0});Ue((await na()).agents||[]);let n=e.id||(P.value.find(e=>e.name===t)||{}).id;n?await Ht(n):console.warn(`[onboarding] POST /agents returned no id for agent:`,t,e)}catch(e){a.value=e.error?.message||e.message||`Failed to create agent`}finally{o.value=!1}}}}>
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
    `}function Ps(){let e=i(`probing`),t=i(!1),n=i(!1);return r(()=>{let n=!1,r=r=>{n||(e.value=r,r===`key`&&(t.value=!0))};return us().then(e=>r(As(e)?`name`:`key`)).catch(e=>{console.warn(`[onboarding] GET /auth/keys failed:`,e),r(`key`)}),()=>{n=!0}},[]),e.value===`probing`?u`
            <div id="onboarding">
                <div class="onboard-card">
                    <h2>Welcome to ALMS</h2>
                    <p class="onboard-hint">Checking configuration...</p>
                </div>
            </div>
        `:u`
        <div id="onboarding">
            ${e.value===`key`?u`<${Ms}
                    onSaved=${()=>{n.value=!0,e.value=`name`}}
                    onSkip=${()=>{e.value=`name`}} />`:u`<${Ns}
                    stepLabel=${t.value?`Step 2 of 2`:null}
                    keySaved=${n.value} />`}
        </div>
    `}function Fs(e){if(!e)return``;if(e.status===`done`)return`Done`;if(e.status===`fail`)return`Failed`;if(e.status===`cancelled`)return`Cancelled`;let t=e.activity;if(!t||!t.kind)return`Starting…`;switch(t.kind){case`reasoning`:return`Reasoning…`;case`writing`:return`Writing…`;case`tool_start`:return t.tool?`Using ${t.tool}`:`Using tool`;case`tool_end`:return`Running…`;default:return`Running…`}}function Is(){let e=Object.entries(me.value);return e.length===0?null:u`
        <div class="sa-bar" role="group" aria-label="Subagents">
            <span class="sa-bar-label">Subagents</span>
            ${e.map(([e,t])=>{let n=t.status===`running`,r=t.displayName||e,i=Fs(t),a=()=>{t.sessionId&&ge(t.sessionId)},o=e=>{ya(e)&&a()},s=e=>{va(e)&&(e.preventDefault(),a())},c=t.task?`${r}: ${t.task} — open subagent session`:`${r} — open subagent session`,l=Ae(t.sessionId),d=e=>t=>{if(t.stopPropagation(),t.key===`Escape`){t.preventDefault(),fe();return}(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),e(t))},f=e=>{e.stopPropagation(),ye(t.sessionId)},p=e=>{e.stopPropagation(),je(t.sessionId)},m=e=>{e.stopPropagation(),fe()};return u`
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
    `}var Ls=[{id:`workspace`,label:`Workspace`,title:`Workspace files for this agent`,Icon:Qt},{id:`timeline`,label:`Timeline`,title:`Everything this agent has done, across sessions`,Icon:un},{id:`runs`,label:`Runs`,title:`Runs by this agent`,Icon:ln},{id:`audit`,label:`Audit`,title:`Tool decisions recorded for this session`,Icon:dn}];function Rs(e,t,n,r){if(r>0)return{lamp:`hold`,text:r===1?`Waiting for your decision`:`Waiting for ${r} decisions`};let i=Be(e,t);return i?{lamp:`busy`,text:i}:n?{lamp:`busy`,text:`Running…`}:{lamp:`idle`,text:`Idle`}}function zs(){let e=We.value,{phase:t,detail:n}=ke.value,r=!!F.value,a=re.value.filter(e=>e.type===`approval`).length,o=i(!1);if(!e)return null;let s=Rs(t,n,r,a),c=K.value,l=D.value,d=l&&l.agent_id===e.id&&(l.session_type===`chat`||l.session_type===`telegram`);return u`
        <div class="session-head">
            <div class="session-head-id">
                <span class="lamp lamp--${s.lamp}" aria-hidden="true"></span>
                <h2 class="session-head-agent">${e.name}</h2>
                ${d&&u`
                    <span class="session-head-session" title=${`Session `+l.id}>${Gn(l)}</span>
                `}
                <span class="agent-status-label session-head-status session-head-status--${s.lamp}">${s.text}</span>
            </div>
            <div class="view-switch" role="group" aria-label="Inspect">
                ${Ls.map(({id:e,label:t,title:n,Icon:r})=>u`
                    <button class="view-btn ${c===e?`active`:``}" type="button" key=${e}
                            title=${n}
                            aria-label=${t}
                            aria-pressed=${c===e}
                            data-opens-view=${e}
                            onClick=${()=>tr(e)}>
                        <${r} />
                        <span class="view-btn-label">${t}</span>
                    </button>
                `)}
                <button class="view-btn" type="button"
                        title="Model, posture and other settings for this agent"
                        aria-label="Agent settings"
                        onClick=${()=>{o.value=!0}}>
                    <${fn} />
                    <span class="view-btn-label">Agent settings</span>
                </button>
            </div>

            ${o.value&&u`
                <${no}
                    agent=${e}
                    onClose=${()=>{o.value=!1}} />
            `}
        </div>
    `}function Bs(e){let t=document.getElementById(Pi(e));if(!t)return;let n=typeof window.matchMedia==`function`&&window.matchMedia(`(prefers-reduced-motion: reduce)`).matches;t.scrollIntoView({block:`center`,behavior:n?`auto`:`smooth`}),t.focus({preventScroll:!0})}function Vs(){let e=re.value.filter(e=>e.type===`approval`);if(e.length===0)return null;let t=e[0],n=[...new Set(e.map(e=>e.tool).filter(Boolean))];return u`
        <div class="decision-strip" role="status">
            <span class="lamp lamp--hold" aria-hidden="true"></span>
            <span class="decision-strip-text">
                ${e.length===1?`This run is waiting for your decision on `:`This run is waiting for ${e.length} decisions: `}
                ${n.map((e,t)=>u`${t>0?`, `:``}<code>${e}</code>`)}
            </span>
            <button class="btn btn-quiet decision-strip-btn" type="button"
                    onClick=${()=>Bs(t.approvalId)}>
                Review
            </button>
        </div>
    `}var Hs=a(!1),Us=new Set;function Ws(e,t,n){return e.fromAgent?e.fromAgent===t[0]?`left`:`right`:e.type===`agent`||e.role===`assistant`?n?n===t[0]?`left`:`right`:`left`:e.type===`user`||e.role===`user`?n?n===t[0]?`right`:`left`:`right`:`center`}function Gs({msg:e,participants:t,perspectiveAgent:n}){let i=Ws(e,t,n),a=e.fromAgent||(i===`left`?t[0]:t[1])||`?`,o=l(e.text||``),c=e.type===`agent`||e.role===`assistant`,d=s(null);return r(()=>{c&&jr(d.current)},[o,c]),u`
        <div class="dm-msg dm-msg-${i}">
            <div class="dm-msg-name-row dm-msg-name-row-${i}">
                <div class="dm-msg-name">${a}</div>
                <${Mr} ts=${e.ts} />
            </div>
            <div class="dm-msg-bubble markdown-body" ref=${d}
                 dangerouslySetInnerHTML=${{__html:o}} />
        </div>
    `}function Ks({text:e}){return u`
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
                        <${Ei} key=${e.id} ...${e} />
                    `)}
                </div>
            `}
        </div>
    `}async function Ys(){let e=x.value;if(!(!e||Hs.value)){Hs.value=!0;try{await xe(e)}catch(e){console.error(`[cancel-dm] failed:`,e)}finally{Hs.value=!1}}}function Xs(){let e=s(null),t=C.value;r(()=>{let t=0,r=n(()=>{re.value,cancelAnimationFrame(t),t=requestAnimationFrame(()=>{gr(e.current)})});return()=>{cancelAnimationFrame(t),r()}},[]);let i=re.value,a=We.value?We.value.name:null,o=t.length>=2?`${t[0]} and ${t[1]}`:`DM conversation`,c=!!F.value,l=!!Te.value,d=c||l,f=Hs.value;return u`
        <div class="context-bar dm-view-header">
            <span class="dm-view-header-icon"><${hn} /></span>
            <span class="dm-view-header-label">${o}</span>
            <span class="tag dm-view-header-badge">Read-only</span>
        </div>
        <div class="dm-thread" ref=${e}>
            ${i.length===0&&u`
                <div class="empty-state">No messages in this conversation yet.</div>
            `}
            ${i.map(e=>{if(e.type===`dm_ended`){let t=`Conversation ended: ${e.reason||`ended`}`;return u`<${Ks} key=${e.id} text=${t} />`}if(e.type===`system`)return u`<${Ks} key=${e.id} text=${e.text} />`;if(e.type===`notification`){let t=e.metadata||{};if(t.type===`dm_ended_notification`){let n=Fe[t.reason]||t.reason||`ended`,r=t.detail?`DM with ${t.peer||`unknown`} ended: ${n} (${t.detail})`:`DM with ${t.peer||`unknown`} ended: ${n}`;return u`<${Ks} key=${e.id} text=${r} />`}return u`<${Ks} key=${e.id} text=${e.text} />`}if(e.type===`error`)return u`<div key=${e.id} class="dm-msg dm-msg-center"><div class="dm-msg-error">${e.text}</div></div>`;if(e.type===`tokens`)return null;if(e.type===`thinking`){let t=`Thinking…`;if(e.pending)t=`Sending…`;else if(e.queuedBehind>0)t=`Queued, position ${e.queuedBehind}\u2026`;else if(e.source){let n=e.source.startsWith(`peer:`)?e.source.slice(5):e.source;n&&(t=`${n} is thinking\u2026`)}return u`<div key=${e.id} class="dm-msg dm-msg-center"><div class="dm-msg-thinking">${t}</div></div>`}if(e.type===`warning`)return u`<${Ks} key=${e.id} text=${e.text||`Warning`} />`;if(e.type===`run_boundary`){if(!e.status||e.status===`completed`)return null;let t=e.status===`failed`?`run failed`:e.status===`cancelled`?`run cancelled`:`run ${e.status}`;return u`<${Ks} key=${e.id} text=${t} />`}if(e.type===`subagent_completed`){let t=`Subagent '${e.name||`subagent`}' ${e.status===`fail`?`failed`:`completed`}`;return u`<${Ks} key=${e.id} text=${t} />`}if(e.type===`job_completed`)return u`<${Ks} key=${e.id} text=${`Job '${e.jobName||`job`}' ${e.status||`completed`}`} />`;if(e.type===`context_debug`)return u`<${Mi} key=${e.id} ...${e} />`;if(e.type===`dm_reasoning`)return u`<${Js} key=${e.id} ...${e} />`;if(e.type===`tool`){if(e.tool===`send_message`&&e.status===`done`&&!e.error)return null;Us.has(e.id)||(Us.add(e.id),console.warn(`[DmConversationView] ungrouped DM tool rendered as a standalone sibling row — this fallback is meant to be dead post-#1076/#1154. Tool:`,e.tool,`id:`,e.id,`runId:`,e.runId));let n=Ws({type:`agent`,role:`assistant`},t,a),r=n===`left`?t[0]:t[1];return u`
                        <div key=${e.id} class="dm-msg dm-msg-${n} dm-msg-tool-row">
                            <div class="dm-msg-name">${r||`?`}</div>
                            <${Ei} ...${e} />
                        </div>
                    `}if(e.type===`image`){let n=Ws(e,t,a),r=e.fromAgent||(n===`left`?t[0]:t[1])||`?`;return u`
                        <div key=${e.id} class="dm-msg dm-msg-${n}">
                            <div class="dm-msg-name-row dm-msg-name-row-${n}">
                                <div class="dm-msg-name">${r}</div>
                                <${Mr} ts=${e.ts} />
                            </div>
                            <div class="dm-msg-bubble">
                                ${e.url?u`<img src=${e.url} alt=${e.alt||``} class="dm-msg-image" />`:`[Image${e.alt?`: `+e.alt:``}]`}
                            </div>
                        </div>
                    `}return e.type===`user`||e.type===`agent`?u`<${Gs} key=${e.id} msg=${e} participants=${t} perspectiveAgent=${a} />`:null})}
        </div>
        <div class="dm-view-footer">
            ${d?u`
                    <button class="btn btn-quiet btn-danger dm-cancel-btn" type="button"
                            disabled=${f}
                            title="Stop this DM conversation"
                            aria-label="Stop conversation"
                            onClick=${Ys}>
                        <${nn} />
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
    `}n(()=>{let e=We.value;document.title=e?`ALMS - ${e.name}`:`ALMS`});function $s(e){let t=[],n=0;for(;n<e.length;)if(e[n].type===`tool`){let r=[];for(;n<e.length&&e[n].type===`tool`;)r.push(e[n]),n++;r.length>1?t.push({_isToolGroup:!0,key:`tg-`+r[0].id,tools:r}):t.push(r[0])}else t.push(e[n]),n++;return t}function ec(e,t,n){return t?{Icon:mn,label:e?.agent_name?e.agent_name+` notifications`:`Notification session`}:e?.session_type===`job`?{Icon:$t,label:n?n+` job session`:`Job session`}:e?.session_type===`subagent`?{Icon:gn,label:`Subagent session`}:{Icon:rn,label:`Internal session`}}function tc({messagesRef:e,internalActive:t}){let n=$s(Zs(re.value));return u`
        <div id="messages" class="transcript" role="log" aria-live="polite" ref=${e}>
            ${re.value.length===0&&u`
                <div class="empty-state">
                    ${t?`Nothing has happened in this session yet.`:`Nothing here yet. Tell the agent what to do, below.`}
                </div>
            `}
            ${n.map(e=>{if(e._isToolGroup)return u`
                        <${Di} key=${e.key} count=${e.tools.length}>
                            ${e.tools.map(e=>u`<${Ei} key=${e.id} ...${e} />`)}
                        <//>
                    `;let t=e;if(t.type===`user`||t.type===`agent`)return u`<${Ir} key=${t.id} type=${t.type} text=${t.text} sealed=${t.sealed} fromAgent=${t.fromAgent} reasoning=${t.reasoning} ts=${t.ts} />`;if(t.type===`tool`)return u`<${Ei} key=${t.id} ...${t} />`;if(t.type===`context_debug`)return u`<${Mi} key=${t.id} ...${t} />`;if(t.type===`approval`)return u`<${Fi} key=${t.id} ...${t} />`;if(t.type===`job_completed`)return u`<${Ui} key=${t.id} jobName=${t.jobName} status=${t.status} summary=${t.summary} ts=${t.ts} runId=${t.runId} truncated=${t.truncated} jobSessionUuid=${t.jobSessionUuid} jobSessionId=${t.jobSessionId} />`;if(t.type===`subagent_completed`)return u`<${qi} key=${t.id}
                        name=${t.name} task=${t.task} status=${t.status}
                        toolCount=${t.toolCount} durationMs=${t.durationMs}
                        sessionId=${t.sessionId} summary=${t.summary} />`;if(t.type===`image`)return u`<${Lr} key=${t.id}
                        role=${t.role} fromAgent=${t.fromAgent} ts=${t.ts}
                        url=${t.url} alt=${t.alt} />`;if(t.type===`error`)return u`<${Br} key=${t.id} text=${t.text} code=${t.code} />`;if(t.type===`warning`)return u`<${Vr} key=${t.id} id=${t.id} text=${t.text} code=${t.code} />`;if(t.type===`run_boundary`)return u`<${Ur} key=${t.id} status=${t.status} error=${t.error} />`;if(t.type===`system`)return u`<${Hr} key=${t.id} text=${t.text} />`;if(t.type===`dm_ended`)return u`<${Wr} key=${t.id} peer=${t.peer} reason=${t.reason} detail=${t.detail} />`;if(t.type===`notification`){let e=t.metadata||{};return e.type===`dm_ended_notification`?u`<${Wr} key=${t.id} peer=${e.peer||`unknown`} reason=${Fe[e.reason]||e.reason||`conversation ended`} detail=${e.detail} />`:u`<${Hr} key=${t.id} text=${t.text} />`}return t.type===`tokens`?u`<${zr} key=${t.id} usage=${t.usage} />`:t.type===`thinking`?u`<${Rr} key=${t.id}
                        pending=${t.pending} queuedBehind=${t.queuedBehind} source=${t.source} />`:null})}
        </div>
    `}function nc(){let e=x.value;return u`
        <div class="context-bar sa-breadcrumb">
            <button class="btn btn-quiet sa-breadcrumb-btn" type="button" onClick=${()=>we()}>
                <${pn} />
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
    `}function rc(){let e=s(null);r(()=>{let t=0,r=n(()=>{re.value,cancelAnimationFrame(t),t=requestAnimationFrame(()=>{gr(e.current)})});return()=>{cancelAnimationFrame(t),r()}},[]);let t=$e.value||nt.value,i=y.value,a=f.value,o=le.value,c=D.value,l=ec(c,o,ce.value),d=c?.session_type?`internal-session-`+c.session_type:``;return u`
        <main id="chat">
            <${zs} />
            <${Os} sessionId=${x.value} onOpenSettings=${()=>Jt(`summaries`)} />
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
                <${Yi} />
                <${Is} />
                <${Vs} />
                ${a?u`
                        <div class="internal-session-footer">
                            <span class="internal-session-footer-text">
                                Agents write this session. You can read it, not reply in it.
                            </span>
                        </div>
                    `:u`<${ta} />`}
            `}
        </main>
    `}function ic(){return u`
        <header class="setup-bar">
            <h1 class="wordmark">ALMS</h1>
            <span class="lamp lamp--${sr(U.value,j.value)}" aria-hidden="true"></span>
            <!-- Not a live region while the stream-dead banner is up: the
                 banner announces it, once. See Sidebar. -->
            <span id="status" role=${j.value?void 0:`status`}>${cr(U.value,j.value,Oe.value)}</span>
            ${et.value&&u`
                <button class="retry-btn" type="button" onClick=${tt}>Retry</button>
            `}
            <span class="setup-bar-spacer"></span>
            <button class="icon-btn" type="button"
                    aria-label=${J.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                    title=${J.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                    onClick=${ir}>
                ${J.value===`dark`?u`<${sn} />`:u`<${cn} />`}
            </button>
            <button class="btn btn-quiet settings-btn" type="button" onClick=${Jt}>
                <${rn} />
                Settings
            </button>
        </header>
    `}function ac(){return u`
        <${Qs} />
        ${P.value.length>0?u`
                <${fr} />
                <div id="main">
                    <${dr} />
                    <${rc} />
                    <${ls} />
                </div>`:u`
                <${ic} />
                <${Ps} />`}
        <${Ds} open=${Kt.value} section=${qt.value} onClose=${Yt} />
    `}c(u`<${ac} />`,document.getElementById(`app`));function oc(){et.value=!1,U.value=`connecting...`,zt().then(()=>{U.value=`connected`}).catch(()=>{U.value=`offline`,et.value=!0})}rt(oc),Pe(),oc();export{Bt as a,zt as i,Zi as n,It as o,Xi as r,Ht as s,ta as t};