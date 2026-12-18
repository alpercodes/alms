import{a as e,c as t,i as n,l as r,n as i,o as a,r as o,s,u as c}from"./index-B7mswvLv.js";import{n as l,t as u}from"./deps-Bkojj-0j.js";import{A as d,C as f,D as p,E as m,M as h,N as g,O as _,P as v,S as y,T as b,_ as x,a as S,b as C,c as w,d as ee,f as te,g as T,h as ne,i as re,j as E,l as ie,m as ae,o as D,p as O,r as k,s as A,t as oe,u as se,v as ce,w as j,x as M,y as le}from"./pending-messages-kLbqwoHA.js";import{A as N,B as P,C as ue,D as de,E as fe,F as pe,I as me,M as he,N as ge,P as _e,R as ve,S as ye,T as be,_ as xe,a as Se,c as Ce,d as F,f as we,h as Te,j as Ee,k as De,l as Oe,n as ke,o as Ae,p as je,r as Me,s as Ne,t as Pe,u as Fe,v as Ie,w as Le,x as Re}from"./use-session-stream-DVArxjxE.js";import{t as I}from"./entity-state-Dvifu_4n.js";import{a as ze,n as L,r as R,t as Be}from"./agents-CgeeWXGW.js";import{activeRunId as z,clearRuns as Ve,replaceRuns as He,runListGeneration as Ue,selectedRunId as We}from"./runs-DaA7lIRC.js";import{a as Ge,i as Ke,o as qe,r as Je}from"./chat-actions-uXEv39RD.js";import{agentSwitchLoading as Ye,bootRetryAvailable as Xe,runBoot as Ze,sessionSwitchLoading as Qe,setRunBoot as $e}from"./loading-B7Kx7mx3.js";import{n as et,t as tt}from"./select-generation-DvILpFQd.js";import{n as nt,o as rt,r as it,t as at}from"./runs-Cap_ZOPZ.js";import{a as ot,i as st,r as ct,t as lt}from"./load-session-B9_fTBbF.js";var ut=()=>E(`/settings`),dt=e=>h(`/settings`,e),B=a({});async function ft(){try{B.value=await ut()}catch(e){console.error(`[settings] refresh failed:`,e)}}var V=a(null),H=a(null),U=null,pt=null,mt=0,ht=null,W=null,gt=null;function _t(e,t){let n=t&&t.streamEpoch!=null?String(t.streamEpoch):null;if(bt(),t&&(t.retry||t.manual)||Se(`agent-events`),!e)return;gt!==null&&(clearTimeout(gt),gt=null);let r=localStorage.getItem(`alms_auth_token`),i=new URLSearchParams;r&&i.set(`token`,r),t&&t.lastEventId!=null&&i.set(`last_event_id`,String(t.lastEventId)),n&&i.set(`stream_epoch`,n);let a=i.toString(),o=`/events/session-activity${a?`?`+a:``}`,s=new EventSource(o);U=s,pt=e,t&&t.retry||(mt=0),ht=t&&t.lastEventId!=null?t.lastEventId:null,W=n;let c=!1,l=!1,u=!1,d=!1,f=null,p=null,m=0,h=!1,g=(e,t,n)=>ie(e,t,n,W),_=async(e,t=W)=>{let n=Number.isSafeInteger(e)?e:null,r=t;if(u){d=!0,p===r?n!=null&&(f=f==null?n:Math.max(f,n)):(p=r,f=n);return}if(s!==U)return;u=!0;let i=se(n,r),a=null;try{a=await P(null,{includeDms:!0})}catch(e){console.error(`[agent-events] activity reconciliation failed:`,e)}if(s!==U){w(i);return}a?te(i,a.sessions||[])?m=0:(d=!0,f=n,p=r):w(i),u=!1;let o=d,c=f,l=p;if(d=!1,f=null,p=null,o&&s===U){_(c,l);return}if(!a&&s===U){m++;let e=Math.min(1e3*2**(m-1),3e4);s._reconciliationRetryTimer=setTimeout(()=>{s._reconciliationRetryTimer=null,s===U&&_(null)},e)}};s.addEventListener(`open`,()=>{if(s!==U)return;let e=c||!!(t&&t.reconcileOnOpen);c=!0,l=!0,mt=0,Se(`agent-events`),e&&_(null)});let v=async(t,n)=>{if(!(h||s!==U)){h=!0,s.close(),console.error(`[agent-events] rejected live event; reconciling:`,n);try{let n=await P(null,{includeDms:!0});if(s!==U)return;ae(n.sessions||[],t,W),U=null,_t(e,{lastEventId:t,streamEpoch:W,reconcileOnOpen:!0})}catch(e){console.error(`[agent-events] contract reconciliation failed:`,e),Ne(`agent-events`)}}},y=(e,t)=>s.addEventListener(e,n=>{if(s!==U)return;let r=n.lastEventId,i=r&&/^\d+$/.test(r)?Number(r):null;try{let a=globalThis.__almsContracts;if(!a)throw Error(`Frontend contract bridge is not installed`);t({data:a.parseSseJsonPayload(e,n.data),lastEventId:n.lastEventId}),i!=null&&(ht=r)}catch(t){i==null?(console.error(`[agent-events]`,e,`handler failed:`,t),s.close(),Ne(`agent-events`)):v(i,t)}});y(`session_activity_started`,e=>{let t=e.data,n=/^\d+$/.test(e.lastEventId)?Number(e.lastEventId):null;g(`session_activity_started`,t,n)}),y(`session_activity_ended`,e=>{let t=e.data,n=/^\d+$/.test(e.lastEventId)?Number(e.lastEventId):null;g(`session_activity_ended`,t,n)}),y(`stream_state`,e=>{let t=e.data,n=!!(W&&t.stream_epoch&&W!==t.stream_epoch);if(t.stream_epoch&&(W=t.stream_epoch),t.requires_reconciliation||n){let e=Number.isSafeInteger(t.newest)?t.newest:null;_(e)}}),s.onerror=()=>{if(s!==U)return;let t=l;if(l=!1,t&&s.readyState!==EventSource.CLOSED)return;s.close(),mt++,mt>=4&&(mt===4&&console.warn(`[agent-events] still unreachable after`,mt,`attempts for agent`,e,`— retrying in the background`),Ce(`agent-events`));let n=Math.min(2e3*2**(mt-1),3e4),r=e,i=ht,a=W;gt=setTimeout(()=>{gt=null,pt===r&&_t(r,{lastEventId:i,streamEpoch:a,reconcileOnOpen:!0,retry:!0})},n)}}function vt(){if(mt=0,U&&U.readyState===EventSource.OPEN)return;let e=pt;e?_t(e,{lastEventId:ht,streamEpoch:W,reconcileOnOpen:!0,manual:!0}):Se(`agent-events`)}Fe(vt);function yt(){bt(),Se(`agent-events`)}function bt(){U&&=(U._reconciliationRetryTimer!=null&&(clearTimeout(U._reconciliationRetryTimer),U._reconciliationRetryTimer=null),U.close(),null),pt=null,ht=null,W=null,gt!==null&&(clearTimeout(gt),gt=null)}function xt(e,t){return!t||typeof t!=`string`?e??null:t===e?null:t}function St(e){return!e||typeof e!=`string`?null:e}function Ct(e,t){return!t||typeof t!=`string`||!e||typeof e!=`string`?!1:e===t}function wt(e){let t=new Map;if(!Array.isArray(e))return t;for(let n of e){if(!n||typeof n.agent_id!=`string`||!n.agent_id)continue;let e=t.get(n.agent_id);e?e.push(n):t.set(n.agent_id,[n])}return t}function Tt(e,t){if(!e||!t||typeof t!=`string`)return!1;if(e.session_type===`notification`)return ct(e.agent_name,t);if(e.session_type===`dm`){let n=e.participants;return Array.isArray(n)&&n.some(e=>ct(e,t))}return!1}function Et(e,t){if(!Array.isArray(e))return[];let n=e.map((e,n)=>({s:e,idx:n,owned:+!Tt(e,t)}));return n.sort((e,t)=>e.owned-t.owned||e.idx-t.idx),n.map(e=>e.s)}function Dt(e){return Array.isArray(e)?e.filter(e=>e&&e.session_type!==`notification`&&e.session_type!==`job`&&e.session_type!==`subagent`):[]}function Ot(e){return Array.isArray(e)?e.filter(e=>e&&e.session_type===`job`):[]}function kt(e){return Array.isArray(e)?e.filter(e=>e&&e.session_type===`subagent`):[]}function At(e){return!!e&&e.session_type!==`subagent`}var jt=`alms_active_agent`,G=0;function Mt(e){return`alms_active_session_${e}`}function Nt(e,t){e&&t&&localStorage.setItem(Mt(e),t)}function Pt(e,t,n){if(n){let e=t.find(e=>e.id===n);if(e)return e}let r=localStorage.getItem(Mt(e));if(r){let e=t.find(e=>e.id===r);if(e)return e}return t[0]||null}async function Ft(e,t){let n=localStorage.getItem(Mt(e));if(!n||t.some(e=>e.id===n))return null;try{return await ve(n),n}catch(t){return t&&t.status===404&&localStorage.removeItem(Mt(e)),null}}async function It(){try{let e=await ut();B.value=e,ze(e.agents||[]);let t=localStorage.getItem(jt),n=R.value.find(e=>e.is_default),r=R.value[0],i=R.value.find(e=>e.id===t)||n||r;i&&(L.value=i.id,M.value=St(i.id),localStorage.setItem(jt,i.id),await Rt(i.id))}catch(e){throw console.error(`[boot] failed:`,e),e}}async function Lt(){try{return(await P(null,{includeDms:!0})).sessions||[]}catch(e){return console.error(`[fetchCrossAgentSurfaces] failed:`,e),[]}}async function Rt(e,t){let n=++G,r=!1;try{let[i,a]=await Promise.all([P(e,{includeDms:!1}),Lt()]);if(n!==G)return;let o=Dt(i.sessions||[]);m(o,a),ae([...o,...a]),_t(e),r=!0;let s=t?null:await Ft(e,o);if(n!==G)return;if(s)x.value=s,Nt(e,s),await lt(s,{isStale:()=>n!==G,logPrefix:`loadAgentSessions:hidden`});else if(o.length>0){let r=Pt(e,o,t);x.value=r.id,Nt(e,r.id),await lt(r.id,{isStale:()=>n!==G,logPrefix:`loadAgentSessions`})}else{let t=await pe(e,`web-chat-`+Date.now());if(n!==G)return;let[r,i]=await Promise.all([P(e,{includeDms:!1}),Lt()]);if(n!==G)return;m(Dt(r.sessions||[]),i),x.value=t.session_id,Ge([],t.session_id),He(t.session_id,[]),Me(t.session_id)}}catch(t){if(n!==G)return;console.error(`[loadAgentSessions] failed:`,t),r||_t(e,{reconcileOnOpen:!0})}}async function zt(e,t){if(!R.value.find(t=>t.id===e))return;Pe(),yt(),tt(),L.value=e,M.value=St(e),localStorage.setItem(jt,e),Ye.value=!0,x.value=null,We.value=null,p(),Ge([]),O.value=[],V.value=null,H.value=null,Le();let n=Rt(e,t&&t.targetSessionId),r=G;try{await n}finally{r===G&&(Ye.value=!1)}}var Bt=a(!1);function Vt(){Bt.value=!Bt.value}function Ht(){Bt.value=!1}var Ut=a(!1);function Wt(){Ut.value=!0}function Gt(){Ut.value=!1}var K=a(`connecting...`),q=(e,t=16)=>u`<svg class="icon" width=${t} height=${t} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${e}</svg>`,Kt=()=>q(u`<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>`),qt=()=>q(u`<circle cx="6" cy="5.5" r="2.25"/><path d="M2 13c0-2.2 1.8-3.5 4-3.5s4 1.3 4 3.5"/><path d="M10.5 3.6a2.25 2.25 0 010 3.8M12 9.8c1.2.5 2 1.6 2 3.2"/>`),Jt=()=>q(u`<path d="M2 4.5a1 1 0 011-1h3l1.5 1.5H13a1 1 0 011 1v6a1 1 0 01-1 1H3a1 1 0 01-1-1z"/>`),Yt=()=>q(u`<rect x="2.5" y="3.5" width="11" height="10" rx="1"/><path d="M5.5 2v3M10.5 2v3M2.5 7h11"/>`),Xt=()=>q(u`<path d="M4 4l8 8M12 4l-8 8"/>`),Zt=()=>q(u`<path d="M8 13V3M8 3L4 7M8 3l4 4"/>`),Qt=()=>q(u`<rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="currentColor"/>`),$t=()=>q(u`<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2"/>`),en=()=>q(u`<path d="M8 3.5v9M3.5 8h9"/>`),tn=()=>q(u`<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>`),nn=()=>q(u`<circle cx="8" cy="8" r="2.75"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/>`),rn=()=>q(u`<path d="M13 9.5A5.5 5.5 0 016.5 3 5.5 5.5 0 1013 9.5z"/>`),an=()=>q(u`<path d="M2.5 4h7M2.5 8h11M2.5 12h5"/><circle cx="12" cy="4" r="1.25"/><circle cx="10" cy="12" r="1.25"/>`),on=()=>q(u`<path d="M1.5 8.5h3l1.5-4 3 7.5 1.5-3.5h4"/>`),sn=()=>q(u`<path d="M4 2.5h6l2.5 2.5v8.5H4z"/><path d="M6.25 8.5l1.25 1.25 2.25-2.5"/>`),cn=()=>q(u`<path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6"/><circle cx="10" cy="5" r="1.5"/><circle cx="6" cy="11" r="1.5"/>`),ln=()=>q(u`<path d="M13 8H3M3 8l4-4M3 8l4 4"/>`),un=()=>q(u`<path d="M4 11V7.5a4 4 0 018 0V11l1 1.5H3z"/><path d="M6.75 14h2.5"/>`),dn=()=>q(u`<path d="M2.5 5.5h10M12.5 5.5l-2.5-2.5M13.5 10.5h-10M3.5 10.5l2.5 2.5"/>`),fn=()=>q(u`<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="6" r="1.5"/><path d="M4.5 5v6M4.5 9.5c0-2 7-1 7-2"/>`),pn=()=>q(u`<path d="M14 2L2 7l4.5 2L9 14z"/><path d="M6.5 9L14 2"/>`),mn=()=>q(u`<path d="M13 8a5 5 0 11-1.5-3.6"/><path d="M13 3v2.5h-2.5"/>`);async function J(t,n){if(!t||t===x.value)return;Ht();let r=_.value.find(e=>e.id===t)||le.value.find(e=>e.id===t);if(r&&r.session_type!==`dm`&&r.session_type!==`notification`&&r.session_type!==`job`&&r.agent_id&&L.value&&r.agent_id!==L.value&&R.value.some(e=>e.id===r.agent_id)){await zt(r.agent_id,{targetSessionId:t});return}let i=tt();Pe(),e(()=>{x.value=t,Ve(),We.value=null,Ge([],t),O.value=[],H.value=null,Le(),de.value=null,Qe.value=!0}),Nt(L.value,t);try{await lt(t,{isStale:()=>i!==et,logPrefix:n&&n.logPrefix||`navigateToSession`})}finally{i===et&&(Qe.value=!1)}}var hn=`alms.composer.draft.`,gn=`alms.composer.queue.`,_n=64*1024,vn=50,yn=256*1024;function bn(){try{return typeof window<`u`&&!!window.localStorage}catch{return!1}}function xn(e){return hn+e}function Sn(e){return gn+e}function Cn(e){if(!e||!bn())return``;try{let t=localStorage.getItem(xn(e));return typeof t==`string`?t:``}catch{return``}}function wn(e,t){if(!(!e||!bn())){if(!t){try{localStorage.removeItem(xn(e))}catch{}return}try{localStorage.setItem(xn(e),t)}catch{try{let n=t.length>_n?t.slice(0,_n):t;localStorage.setItem(xn(e),n),n.length<t.length&&console.warn(`[composer-storage] draft truncated from %d to %d chars on save (storage quota)`,t.length,n.length)}catch{console.warn(`[composer-storage] draft not persisted (storage rejected both full and truncated writes); in-memory textarea is still authoritative`)}}}}function Tn(e){if(!(!e||!bn()))try{localStorage.removeItem(xn(e))}catch{}}function En(e){if(!e||!bn())return[];try{let t=localStorage.getItem(Sn(e));if(!t)return[];let n=JSON.parse(t);return Array.isArray(n)?n.slice(0,vn).filter(e=>e&&typeof e.text==`string`).map(e=>({text:e.text})):[]}catch{return[]}}function Dn(e,t){if(!(!e||!bn()))try{if(!Array.isArray(t)||t.length===0){localStorage.removeItem(Sn(e));return}let n=t.slice(0,vn).map(e=>({text:e.text})),r=JSON.stringify(n);for(;r.length>yn&&n.length>0;)n=n.slice(0,-1),r=JSON.stringify(n);if(n.length===0){localStorage.removeItem(Sn(e));return}localStorage.setItem(Sn(e),r)}catch{}}function On(e){if(!(!e||!bn()))try{localStorage.removeItem(Sn(e))}catch{}}function kn(e){Tn(e),On(e)}function An(e,t,n){return!n||!Array.isArray(e)||e[0]!==t?e:e.slice(1)}function jn({restoredQueue:e,activeRunId:t,activeAgentId:n}){return!Array.isArray(e)||e.length===0?{drain:!1,head:null,remaining:[]}:t||!n?{drain:!1,head:null,remaining:e}:{drain:!0,head:e[0],remaining:e.slice(1)}}var Mn={chat:{Icon:Kt,cls:``,label:`Chat session`},dm:{Icon:dn,cls:`dm`,label:`DM conversation`},notification:{Icon:un,cls:`notification`,label:`Notification session`},job:{Icon:Yt,cls:`job`,label:`Job session`},subagent:{Icon:fn,cls:`subagent`,label:`Subagent session`},telegram:{Icon:pn,cls:`telegram`,label:`Telegram session`}};function Nn(e){return Mn[e.session_type]||Mn.chat}function Pn(e,t,n,r){if(e===t&&n)return!0;let i=r[e];return!!(i&&!i.finished)}function Fn(e){return J(e,{logPrefix:`selectSession`})}async function In(){if(L.value){Pe(),tt();try{let t=`web-chat-`+Date.now(),n=await pe(L.value,t),[r,i]=await Promise.all([P(L.value,{includeDms:!0}),Lt()]);e(()=>{m(r.sessions||[],i),x.value=n.session_id,Nt(L.value,n.session_id),We.value=null,Ge([],n.session_id),O.value=[],He(n.session_id,[]),H.value=null,Le()}),Me(n.session_id)}catch(e){console.error(`[newSession] failed:`,e)}}}function Ln(e){let t=e.participants;return Array.isArray(t)&&t.length>=2?t.join(` and `):e.context_id||e.id.slice(0,8)}function Rn(e){return e.agent_name?`notifications`:e.context_id||e.id.slice(0,8)}function zn(e){let t=e.context_id||``;return t.startsWith(`job_`)&&t.length>4?`job `+t.slice(4,12):t||e.id.slice(0,8)}function Bn(e){return e.agent_name?`subagent`:e.context_id||e.id.slice(0,8)}function Vn(e){return e.session_type===`dm`?Ln(e):e.session_type===`notification`?Rn(e):e.session_type===`job`?zn(e):e.session_type===`subagent`?Bn(e):e.context_id||e.id.slice(0,8)}function Hn(e){if(e.session_type===`notification`&&e.agent_name)return e.agent_name;if(e.session_type===`job`&&e.agent_id){let t=R.value.find(t=>t.id===e.agent_id);return t?t.name:null}if(e.session_type===`subagent`&&e.parent_agent_id){let t=R.value.find(t=>t.id===e.parent_agent_id);return t?t.name:null}return null}function Un(e,t){return e.session_type===`subagent`?`Invoked by `+t:`Owned by `+t}function Wn({session:t,activeAgentName:n}){let r=i(!1),a=i(null),o=x.value,s=t.id===o,c=Pn(t.id,o,z.value,ee.value),l=Nn(t),d=l.cls?` session-item-`+l.cls:``,f=e=>{e.stopPropagation(),r.value=!0,a.value=setTimeout(()=>{r.value=!1},3e3)},p=async n=>{n.stopPropagation(),a.value&&=(clearTimeout(a.value),null),r.value=!1;try{await me(t.id),kn(t.id),Je(t.id),Ve(t.id),t.id===x.value&&(Pe(),e(()=>{x.value=null,We.value=null,H.value=null,Le(),O.value=[]}));let[n,r]=await Promise.all([P(L.value,{includeDms:!0}),Lt()]);m(n.sessions||[],r)}catch(e){console.error(`[deleteSession] failed:`,e)}},h=e=>{e.stopPropagation(),a.value&&=(clearTimeout(a.value),null),r.value=!1},g=Vn(t),_=t.session_type===`chat`?``:`
Type: `+t.session_type,v=Hn(t);return u`
        <div class="session-item${d}${Tt(t,n)?` session-item-active-agent`:``} ${s?`active`:``} ${c?`has-run`:``}"
             role="option"
             aria-selected=${s}
             tabindex="0"
             title=${`ID: `+t.id+`
Context: `+t.context_id+_}
             onClick=${()=>Fn(t.id)}
             onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),Fn(t.id))}}>
            <span class="session-type-icon session-type-icon-${l.cls||`default`}" title=${l.label}><${l.Icon} /></span>
            <span class="session-label">${g}</span>
            ${c&&u`<span class="lamp lamp--busy session-run-lamp" role="img" aria-label="Run in progress"></span>`}
            ${v&&u`<span class="session-agent-attribution" title=${Un(t,v)}>${v}</span>`}
            ${At(t)&&(r.value?u`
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
                            onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),f(e))}}><${Xt} /></button>
                `)}
        </div>
    `}function Gn({label:e,cls:t,id:n}){return u`
        <div class="session-section-divider ${t||``}" role="presentation" id=${n}>
            <span class="session-section-divider-label">${e}</span>
        </div>
    `}function Kn({expanded:e,count:t,headerId:n}){let r=e=>{e.stopPropagation(),b.value=!b.value};return u`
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
    `}function qn(e){let t=xt(M.value,e);M.value=t,t&&t!==L.value&&zt(t)}function Jn({agent:e,expanded:t,sessionCount:n,isActive:r,headerId:i}){let a=t=>{t.stopPropagation(),qn(e.id)},o=t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),qn(e.id))},s=r?t?`Collapse sessions`:`Expand sessions`:`Switch to `+e.name;return u`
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
    `}function Yn(e){let t=new Set,n=[];for(let r of e){if(r.session_type!==`dm`||!Array.isArray(r.participants)||r.participants.length<2)continue;let e=r.context_id||r.id;t.has(e)||(t.add(e),n.push(r))}return n}function Xn(){let e=_.value,t=le.value,n=R.value,r=L.value,i=M.value,a=Be.value?Be.value.name:null,o=wt(e.filter(e=>e.session_type!==`dm`&&e.session_type!==`notification`&&e.session_type!==`job`&&e.session_type!==`subagent`&&e.session_type!==`episodic`)),s=wt(kt(t)),c=wt(t.filter(e=>e.session_type!==`dm`&&e.session_type!==`notification`&&e.session_type!==`job`)),l=Et(Yn(t),a),d=Et(t.filter(e=>e.session_type===`notification`),a),f=Ot(t),p=b.value;return u`
        <div class="sidebar-section">
            <div id="session-list" role="listbox" aria-label="Sessions">
                ${(!n||n.length===0)&&l.length===0&&d.length===0&&f.length===0?u`<div class="empty-state">No sessions</div>`:null}
                ${n.map(e=>{let t=Ct(i,e.id),n=e.id===r,l=[...o.get(e.id)||[],...s.get(e.id)||[]],d=n?l.length:(c.get(e.id)||[]).length,f=`agent-group-header-`+e.id;return u`
                        <div class="agent-group" key=${e.id}>
                            <${Jn}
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
                                            <${Wn} key=${e.id} session=${e} activeAgentName=${a} />
                                        `)}
                                </div>
                            </div>
                        </div>
                    `})}
                ${l.length>0&&u`
                    <${Gn} label="Direct messages"
                                       cls="session-divider-dm"
                                       id="session-section-dms" />
                    <div role="group" aria-labelledby="session-section-dms">
                        ${l.map(e=>u`
                            <${Wn} key=${e.id} session=${e} activeAgentName=${a} />
                        `)}
                    </div>
                `}
                ${d.length>0&&u`
                    <${Gn} label="Notifications"
                                       cls="session-divider-notification"
                                       id="session-section-notifications" />
                    <div role="group" aria-labelledby="session-section-notifications">
                        ${d.map(e=>u`
                            <${Wn} key=${e.id} session=${e} activeAgentName=${a} />
                        `)}
                    </div>
                `}
                ${f.length>0&&u`
                    <${Kn} expanded=${p}
                                          count=${f.length}
                                          headerId="session-section-jobs" />
                    <div class="agent-group-body"
                         role="group"
                         aria-labelledby="session-section-jobs"
                         data-expanded=${p}>
                        <div class="agent-group-sessions">
                            ${f.map(e=>u`
                                <${Wn} key=${e.id} session=${e} activeAgentName=${a} />
                            `)}
                        </div>
                    </div>
                `}
            </div>
            <button id="new-session-btn" class="btn btn-quiet" type="button" onClick=${In}>
                <${en} />
                New session
            </button>
        </div>
    `}var Y=a(null),X=a(`agents`);function Zn(e){Y.value===e?Y.value=null:(Y.value=e,X.value=e)}var Qn=`alms_theme`;function $n(){let e=localStorage.getItem(Qn);return e===`dark`||e===`light`?e:typeof window<`u`&&typeof window.matchMedia==`function`&&window.matchMedia(`(prefers-color-scheme: light)`).matches?`light`:`dark`}var Z=a($n());function er(){let e=Z.value===`dark`?`light`:`dark`;Z.value=e,localStorage.setItem(Qn,e),document.documentElement.setAttribute(`data-theme`,e)}document.documentElement.setAttribute(`data-theme`,Z.value);var tr=o(()=>B.value.posture||`guarded`),nr={guarded:`Server default posture: runs you start ask for approval before any tool call that is not auto-approved`,autonomous:`Server default posture: tool calls run without asking for approval`,full_control:`Server default posture: tool calls run without asking for approval`};function rr(e,t=!1){return e===`connected`&&t?`hold`:e===`connected`?`ok`:e===`running`?`busy`:e===`error`||e===`offline`?`fail`:`idle`}function ir(e,t=!1,n=!1){return e===`connected`&&t?n?`Live updates stopped`:`Reconnecting…`:e===`connected`?`Connected`:e===`offline`?`Gateway unreachable`:e===`connecting...`?`Connecting`:e}function ar(e){let t=Bt.value;Zn(e),Ht(),t&&requestAnimationFrame(()=>{let t=document.getElementById(`panel-tab-`+e)||document.querySelector(`.topbar [aria-controls="sidebar"]`);t&&t.focus({preventScroll:!0})})}function or(e){if(e.key!==`Escape`)return;e.stopPropagation(),Ht();let t=document.querySelector(`.topbar [aria-controls="sidebar"]`);t&&t.focus({preventScroll:!0})}function sr(){let e=tr.value,t=Bt.value,n=Y.value;return u`
        ${t&&u`<div class="sidebar-backdrop" onClick=${Ht}></div>`}
        <aside id="sidebar" class=${t?`sidebar-open`:``} aria-label="Sessions and system"
               onKeyDown=${t?or:void 0}>
            <div class="side-head">
                <h1 class="wordmark">ALMS</h1>
                <span id="posture-badge" class="tag posture-${e}"
                      title=${nr[e]||`Server default posture`}>${e}</span>
                <button class="icon-btn side-theme" type="button"
                        title=${Z.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                        aria-label=${Z.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                        onClick=${er}>
                    ${Z.value===`dark`?u`<${nn} />`:u`<${rn} />`}
                </button>
                <button class="icon-btn side-close" type="button" aria-label="Close sessions"
                        onClick=${Ht}><${Xt} /></button>
            </div>
            <div class="side-status">
                <span class="lamp lamp--${rr(K.value,F.value)}" aria-hidden="true"></span>
                <!-- While the streams are down the stream-dead banner
                     (role="alert") is what announces it. This line shows the
                     same words for sighted readers but drops its
                     role="status" for that time, so a screen reader hears
                     the event once, not twice. SetupBar in app.js does the
                     same. -->
                <span id="status" role=${F.value?void 0:`status`}>${ir(K.value,F.value,we.value)}</span>
                ${Xe.value&&u`
                    <button class="retry-btn" type="button" onClick=${Ze}>Retry</button>
                `}
            </div>

            <${Xn} />

            <nav class="side-nav" aria-label="System">
                <button class="side-nav-btn ${n===`agents`?`active`:``}" type="button"
                        aria-pressed=${n===`agents`}
                        data-opens-view="agents"
                        onClick=${()=>ar(`agents`)}>
                    <${qt} /><span>Agents</span>
                </button>
                <button class="side-nav-btn ${n===`jobs`?`active`:``}" type="button"
                        aria-pressed=${n===`jobs`}
                        data-opens-view="jobs"
                        onClick=${()=>ar(`jobs`)}>
                    <${Yt} /><span>Jobs</span>
                </button>
                <button class="side-nav-btn settings-btn" type="button"
                        onClick=${Wt}>
                    <${$t} /><span>Settings</span>
                </button>
            </nav>
        </aside>
    `}function cr(){let e=Be.value,t=Bt.value,n=T.value,r=n&&e&&n.agent_id===e.id&&(n.session_type===`chat`||n.session_type===`telegram`);return u`
        <header class="topbar">
            <button class="icon-btn" type="button"
                    aria-label=${t?`Close sessions`:`Open sessions`}
                    aria-expanded=${t}
                    aria-controls="sidebar"
                    onClick=${Vt}>
                ${t?u`<${Xt} />`:u`<${tn} />`}
            </button>
            <span class="topbar-title">
                ${e?e.name:`ALMS`}
                ${r&&u`<span class="topbar-session">${Vn(n)}</span>`}
            </span>
            <span class="lamp lamp--${rr(K.value,F.value)}" aria-hidden="true"></span>
            <span class="topbar-status">${ir(K.value,F.value,we.value)}</span>
        </header>
    `}function lr(e){return e?new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}):``}function ur(e){if(!e)return``;let t=new Date(e),n=new Date;return t.toDateString()===n.toDateString()?lr(e):t.toLocaleDateString([],{month:`short`,day:`numeric`})}function dr(e){if(!e)return``;let t=new Date(e);if(isNaN(t.getTime()))return``;let n=new Date,r=t.toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`});return t.toDateString()===n.toDateString()?r:`${t.toLocaleDateString([],{month:`short`,day:`numeric`})} ${r}`}function fr(e){e&&(e.scrollTop=e.scrollHeight)}function pr(e){if(!e)return``;let t=``;if(typeof e.querySelector==`function`){let n=e.querySelector(`code`);n&&typeof n.textContent==`string`&&(t=n.textContent)}return!t&&typeof e.textContent==`string`&&(t=e.textContent),t?(t.endsWith(`\r
`)?t=t.slice(0,-2):t.endsWith(`
`)&&(t=t.slice(0,-1)),t):``}function mr(){return!!(typeof navigator<`u`&&navigator.clipboard&&typeof navigator.clipboard.writeText==`function`)}var hr=`cb-copy-decorated`,gr=`code-block-wrapper`,_r=`code-block-copy`,vr=`code-block-copy--copied`,yr=`alms-code-copy-live`;function br(){if(typeof document>`u`)return null;let e=document.getElementById(yr);return e||(e=document.createElement(`div`),e.id=yr,e.setAttribute(`aria-live`,`polite`),e.setAttribute(`role`,`status`),e.style.position=`absolute`,e.style.width=`1px`,e.style.height=`1px`,e.style.padding=`0`,e.style.margin=`-1px`,e.style.overflow=`hidden`,e.style.clip=`rect(0, 0, 0, 0)`,e.style.whiteSpace=`nowrap`,e.style.border=`0`,document.body.appendChild(e),e)}function xr(){let e=br();e&&(e.textContent=``,setTimeout(()=>{e.textContent=`Copied to clipboard`},50))}function Sr(){return[`<svg width="14" height="14" viewBox="0 0 20 20" fill="none" `,`stroke="currentColor" stroke-width="1.5" stroke-linecap="round" `,`stroke-linejoin="round" aria-hidden="true">`,`<rect x="7" y="7" width="10" height="10" rx="1.5"/>`,`<path d="M5 13H4a1 1 0 01-1-1V4a1 1 0 011-1h8a1 1 0 011 1v1"/>`,`</svg>`].join(``)}function Cr(){return[`<svg width="14" height="14" viewBox="0 0 20 20" fill="none" `,`stroke="currentColor" stroke-width="2" stroke-linecap="round" `,`stroke-linejoin="round" aria-hidden="true">`,`<path d="M4 10l4 4 8-8"/>`,`</svg>`].join(``)}function wr(e){if(typeof document>`u`)return!1;let t=document.createElement(`textarea`);t.value=e,t.style.position=`fixed`,t.style.top=`-9999px`,t.style.left=`-9999px`,t.setAttribute(`readonly`,``),t.setAttribute(`aria-hidden`,`true`),document.body.appendChild(t);let n=!1;try{t.select(),t.setSelectionRange(0,e.length),n=document.execCommand&&document.execCommand(`copy`)}catch{n=!1}return document.body.removeChild(t),!!n}function Tr(e){e&&(e._copyRevertTimer&&=(clearTimeout(e._copyRevertTimer),null),e.classList.add(vr),e.innerHTML=Cr(),e.setAttribute(`aria-label`,`Copied`),e.title=`Copied`,xr(),e._copyRevertTimer=setTimeout(()=>{e.classList.remove(vr),e.innerHTML=Sr(),e.setAttribute(`aria-label`,`Copy code`),e.title=`Copy code`,e._copyRevertTimer=null},1500))}function Er(e,t,n){e.preventDefault(),e.stopPropagation();let r=pr(t);if(r){if(mr()){navigator.clipboard.writeText(r).then(()=>Tr(n),()=>{wr(r)&&Tr(n)});return}wr(r)&&Tr(n)}}function Dr(e,t=`pre`){if(!e||typeof e.querySelectorAll!=`function`)return;let n=e.querySelectorAll(`.${gr}`);for(let e=0;e<n.length;e++){let t=n[e];if(!t.parentNode)continue;let r=t.querySelector(`pre`);if(!r){t.parentNode.removeChild(t);continue}if(!r.classList.contains(hr)){let e=t.parentNode,n=Array.from(t.childNodes);for(let r=0;r<n.length;r++){let i=n[r];i.nodeType===1&&i.classList&&i.classList.contains(_r)||e.insertBefore(i,t)}e.removeChild(t)}}let r=e.querySelectorAll(t);for(let e=0;e<r.length;e++){let t=r[e];if(t.classList.contains(hr))continue;let n=t.parentNode;if(!n)continue;if(n.classList&&n.classList.contains(gr)){if(!n.querySelector(`.${_r}`)){let e=document.createElement(`button`);e.type=`button`,e.className=_r,e.setAttribute(`aria-label`,`Copy code`),e.title=`Copy code`,e.innerHTML=Sr(),e.addEventListener(`click`,n=>Er(n,t,e)),n.appendChild(e)}t.classList.add(hr);continue}if(!((t.textContent||``).trim().length>0)){t.classList.add(hr);continue}let i=document.createElement(`div`);i.className=gr,n.insertBefore(i,t),i.appendChild(t);let a=document.createElement(`button`);a.type=`button`,a.className=_r,a.setAttribute(`aria-label`,`Copy code`),a.title=`Copy code`,a.innerHTML=Sr(),a.addEventListener(`click`,e=>Er(e,t,a)),i.appendChild(a),t.classList.add(hr)}}function Or({ts:e}){if(!e)return null;let t=dr(e);return t?u`<span class="msg-timestamp" title=${e}>${t}</span>`:null}function kr({text:e,live:t}){let n=i(!1);if(!e)return null;let r=()=>{n.value=!n.value},a=e.length>0?`${e.length.toLocaleString()} characters`:``,o=t?`Thinking…`:`Reasoning`;return u`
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
    `}function Ar({html:e}){let t=s(null);return r(()=>{Dr(t.current)},[e]),u`
        <div class="msg-body markdown-body" ref=${t}
             dangerouslySetInnerHTML=${{__html:e}} />
    `}function jr(e,t){let n=ne.value;return e?`You`:t||n||``}function Mr({type:e,role:t,text:n,sealed:r,fromAgent:i,reasoning:a,ts:o}){let s=e===`user`?`user`:`agent`,c=jr(e===`user`,i),d=e===`agent`&&r===!1,f=e===`agent`&&a?u`<${kr} text=${a} live=${d} />`:null,p=typeof n==`string`&&n.trim().length>0,m=o&&!d;if(e===`agent`&&r){let e=p?l(n):``;return u`
            <div class="msg ${s}">
                <div class="msg-label-row">
                    <div class="msg-label">${c}</div>
                    ${m&&u`<${Or} ts=${o} />`}
                </div>
                ${f}
                ${p&&u`<${Ar} html=${e} />`}
            </div>
        `}return u`
        <div class="msg ${s}">
            <div class="msg-label-row">
                <div class="msg-label">${c}</div>
                ${m&&u`<${Or} ts=${o} />`}
            </div>
            ${f}
            ${(p||d)&&u`
                <div class="msg-body ${d?`streaming-cursor`:``}">${n}</div>
            `}
        </div>
    `}function Nr({role:e,fromAgent:t,ts:n,url:r,alt:i}){let a=e===`user`&&!t;return u`
        <div class="msg ${a?`user`:`agent`}">
            <div class="msg-label-row">
                <div class="msg-label">${jr(a,t)}</div>
                ${n&&u`<${Or} ts=${n} />`}
            </div>
            <div class="msg-body">
                ${r?u`<img class="msg-image" src=${r} alt=${i||``} />`:`[Image${i?`: `+i:``}]`}
                ${i&&u`<div class="msg-image-caption">${i}</div>`}
            </div>
        </div>
    `}function Pr({pending:e,queuedBehind:t,source:n}){let r=`Thinking`,i=`thinking-indicator`;return e?(r=`Sending`,i=`pending-indicator`):t>0?(r=`Queued, position ${t}`,i=`queued-indicator`):n&&n.startsWith(`peer:`)?r=`Replying to message from `+n.slice(5):n===`job`?r=`Running scheduled job`:n===`subagent`&&(r=`Processing subagent result`),u`
        <div class="msg agent msg--status">
            <div class="msg-label-row">
                <div class="msg-label">${ne.value||`Agent`}</div>
            </div>
            <div class="msg-body ${i}">${r}</div>
        </div>
    `}function Fr({usage:e}){if(!e)return null;let t=e.prompt_tokens||0,n=e.completion_tokens||0;if(t+n===0)return null;let r=e.reasoning_tokens,i=e=>e.toLocaleString(),a=typeof r==`number`&&r>0?`, ${i(r)} reasoning`:``;return u`<div class="msg-tokens">${i(t)} tokens in, ${i(n)} out${a}</div>`}function Ir({text:e,code:t}){return u`
        <div class="msg msg-error ${t?`msg-error--${t.toLowerCase()}`:``}" data-code=${t||``}>
            <div class="msg-error-body">
                <div class="msg-error-title">Error</div>
                <div class="msg-error-text">${e}</div>
            </div>
        </div>
    `}function Lr({id:e,text:t,code:n}){let r=i(!1),a=i(!1);return a.value?null:u`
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
                    <button class="msg-warning-dismiss" type="button" onClick=${t=>{t.stopPropagation(),a.value=!0,e&&Ke(t=>t.id!==e)}}
                            title="Dismiss" aria-label="Dismiss warning">
                        <${Xt} />
                    </button>
                </div>
                ${!r.value&&u`
                    <div class="msg-warning-text">${t}</div>
                `}
            </div>
        </div>
    `}function Rr({text:e}){return u`
        <div class="msg-system">
            ${e}
        </div>
    `}function zr({status:e,error:t}){return!e||e===`completed`?u`<div class="run-boundary run-boundary--completed" />`:u`
        <div class="run-boundary ${e===`failed`?`run-boundary--failed`:e===`cancelled`?`run-boundary--cancelled`:``}">
            <span class="run-boundary-label">${e===`failed`?`run failed`:e===`cancelled`?`run cancelled`:`run ${e}`}</span>
        </div>
        ${e===`failed`&&t&&u`
            <div class="run-boundary-error">${t}</div>
        `}
    `}function Br({peer:e,reason:t,detail:n}){return u`
        <div class="dm-ended-banner">
            <span class="dm-ended-label">DM conversation with ${e} ended</span>
            <span class="dm-ended-reason">${t}</span>
            ${n&&u`<span class="dm-ended-detail">${n}</span>`}
        </div>
    `}function Vr(e,t){if(!t)return``;switch(e){case`shell`:case`shell_exec`:return t.command?t.command:t.argv?t.argv.join(` `):``;case`fs_read`:return t.path||``;case`fs_write`:return`${t.mode===`append`?`(append) `:``}${t.path||``}`;case`fs_list`:return t.path||`.`;case`workspace_write`:return`${t.file||``}: ${(t.content||``).slice(0,60)}`;case`http_get`:if(!t.url)return``;try{return new URL(t.url).hostname+` `+t.url}catch{return t.url}case`math`:return t.operation?t.operation+`(`+[t.a,t.b,t.n].filter(e=>e!==void 0).join(`, `)+`)`:``;case`echo`:return t.message||t.text||``;case`send_message`:return t.to?`to ${t.to}`:``;case`invoke_agent`:{let e=t.name||t.subagent_name||``,n=t.task||``;return e&&n?`${e}: ${n.length>60?n.slice(0,60)+`…`:n}`:e}case`read_session`:return(t.session_id?t.session_id.slice(0,8)+`…`:``)+(t.last_n?` (last ${t.last_n})`:``);case`read_subagent_session`:return(t.name||``)+(t.last_n?` (last ${t.last_n})`:``);case`list_agents`:case`list_my_sessions`:return``;case`read_messages`:return t.from?`from ${t.from}`:``;case`ignore_message`:return t.from?`from ${t.from}`:``;default:{let e=Object.entries(t);return e.map(([t,n])=>{let r=typeof n==`string`?n:JSON.stringify(n);return e.length>1?`${t}=${r}`:r}).join(` `)}}}function Hr(e){return e<1024?e+` B`:e<1024*1024?(e/1024).toFixed(1)+` KB`:(e/(1024*1024)).toFixed(1)+` MB`}var Ur=2e3,Wr=800;function Gr(e){if(!e)return``;let t=e.replace(/\\/g,`/`).split(`/`).filter(Boolean);return t.length<=2?t.join(`/`):`…/`+t.slice(-2).join(`/`)}function Q(e){return typeof e==`object`&&!!e&&typeof e.error==`string`}function Kr(e){if(typeof e!=`object`||!e||Q(e))return null;let t=typeof e.task_id==`string`?e.task_id:null,n=typeof e.status==`string`?e.status:null,r=typeof e.command==`string`?e.command:null,i=typeof e.exit_code==`number`?e.exit_code:null,a=typeof e.stdout==`string`?e.stdout:``,o=typeof e.stderr==`string`?e.stderr:``,s=typeof e.error==`string`?e.error:null,c=typeof e.message==`string`?e.message:null;return t&&(n===`submitted`||n===`unknown`||n===`not_found_or_still_running`)?u`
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
    `}function qr(e,t){if(typeof e!=`object`||!e||Q(e)||typeof e.content!=`string`)return null;let n=t&&t.path||``,r=typeof e.lines_returned==`number`?e.lines_returned:null,i=typeof e.total_lines==`number`?e.total_lines:null,a=e.has_more_before===!0,o=e.has_more_after===!0,s=typeof e.note==`string`?e.note:null,c=e.byte_budget_exceeded===!0,l=e.line_truncated===!0,d=[];r!=null&&i!=null?r===i?d.push(`${r} lines (full file)`):d.push(`${r} of ${i} lines`):r!=null&&d.push(`${r} lines`),a&&d.push(`more before`),o&&d.push(`more after`),c&&d.push(`byte-budget exceeded`),l&&d.push(`per-line truncated`);let f=d.join(` · `),p=e.content||``;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label tc-file-header">
                ${n?Gr(n):`File content`}
            </div>
            ${p?u`<pre class="tc-detail-content tc-code-block">${p}</pre>`:u`<pre class="tc-detail-content tc-detail-muted">${s||`(empty)`}</pre>`}
            ${f&&u`<div class="tc-detail-footer">${f}</div>`}
            ${p&&s&&u`<div class="tc-detail-footer">${s}</div>`}
        </div>
    `}function Jr(e){if(typeof e!=`object`||!e||Q(e))return null;let t=typeof e.path==`string`&&e.path||typeof e.file==`string`&&e.file||null,n=typeof e.replacements==`number`?e.replacements:null,r=typeof e.mode==`string`?e.mode:null,i=e.ok===!0;return t?u`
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
    `:null}function Yr(e){if(typeof e!=`object`||!e||Q(e)||!Array.isArray(e.matches))return null;let t=e.matches,n=e.truncated===!0,r=typeof e.truncated_lines==`number`&&e.truncated_lines>0?e.truncated_lines:0;if(t.length===0)return u`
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
    `}function Xr(e){if(typeof e!=`object`||!e||Q(e)||!Array.isArray(e.files))return null;let t=e.files,n=typeof e.total==`number`?e.total:t.length,r=e.truncated===!0;if(t.length===0)return u`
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
    `}function Zr(e){if(typeof e!=`object`||!e||Q(e)||!Array.isArray(e.entries))return null;let t=typeof e.path==`string`?e.path:``,n=e.entries;return n.length===0?u`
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
    `}function Qr(e,t,n){let r=n&&n.showFull;if(typeof e!=`object`||!e||Q(e))return null;let i=typeof e.status==`number`?e.status:null,a=typeof e.content_type==`string`?e.content_type:null,o=e.body;if(i==null&&o===void 0)return null;let s=a&&a.toLowerCase().includes(`application/json`),c;if(typeof o==`string`)c=o;else if(o==null)c=``;else try{c=JSON.stringify(o,null,2)}catch{c=String(o)}let l=c.length>Ur,d=r&&!r.value&&l?c.slice(0,Ur)+`…`:c,f=e=>{e.stopPropagation(),r&&(r.value=!r.value)},p=i!=null&&i>=200&&i<400?`tc-kv-badge`:`tc-kv-badge tc-kv-badge-fail`,m=[];if(e.headers&&typeof e.headers==`object`&&!Array.isArray(e.headers)){let t=Object.keys(e.headers).sort();for(let n of t){let t=e.headers[n];if(Array.isArray(t))for(let e of t)m.push([n,typeof e==`string`?e:String(e)]);else typeof t==`string`&&m.push([n,t])}}let h=m.length;return u`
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
    `}function $r(e,t,n){let r=n&&n.showFull;if(typeof e!=`object`||!e||Q(e))return null;let i=typeof e.task_id==`string`?e.task_id:null,a=typeof e.session_id==`string`?e.session_id:null,o=typeof e.response==`string`?e.response:``,s=t&&(t.name||t.subagent_name)||``;if(i)return u`
            <div class="tc-detail-section">
                <div class="tc-detail-label">Subagent (background)</div>
                <div class="tc-status-row">
                    ${s&&u`<span class="tc-kv-badge">${s}</span>`}
                    <span class="tc-kv-mono">task_id: ${i}</span>
                </div>
                ${a&&u`
                    <button class="tc-detail-link"
                        type="button"
                        onClick=${e=>{e.stopPropagation(),J(a,{logPrefix:`invokeAgentLink`})}}>
                        View full session
                    </button>
                `}
            </div>
        `;if(!o&&!a)return null;let c=o.length>Wr,l=r&&!r.value&&c?o.slice(0,Wr)+`…`:o;return u`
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
                    onClick=${e=>{e.stopPropagation(),J(a,{logPrefix:`invokeAgentLink`})}}>
                    View full session
                </button>
            </div>
        `}
    `}function ei(e){if(typeof e!=`object`||!e||Q(e))return null;let t=e.delivered===!0,n=typeof e.dm_session_id==`string`?e.dm_session_id:null,r=typeof e.note==`string`?e.note:null;return!t&&!n?null:u`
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
    `}function ti(e,t,n){let r=n&&n.tool;if(typeof e!=`object`||!e||Q(e))return null;let i=Array.isArray(e.messages)?e.messages:null,a=typeof e.summary==`string`&&e.summary.length>0?e.summary:null,o=typeof e.peer==`string`?e.peer:null,s=typeof e.subagent==`string`?e.subagent:null,c=typeof e.session_id==`string`?e.session_id:null,l=typeof e.note==`string`&&e.note.length>0?e.note:null,d=typeof e.message_count==`number`?e.message_count:typeof e.fallback_message_count==`number`?e.fallback_message_count:null,f=typeof e.showing==`number`?e.showing:typeof e.fallback_showing==`number`?e.fallback_showing:i?i.length:null;if(!i&&a){let e=[];return d!=null&&e.push(`${d} messages total`),c&&e.push(`session: ${c.slice(0,8)}…`),u`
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
    `}function ni(e){if(typeof e!=`object`||!e||Q(e)||!Array.isArray(e.agents))return null;let t=e.agents;return t.length===0?u`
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
    `}function ri(e){if(typeof e!=`object`||!e||Q(e)||!Array.isArray(e.sessions))return null;let t=e.sessions,n=typeof e.total==`number`?e.total:t.length,r=typeof e.showing==`number`?e.showing:t.length;if(t.length===0)return u`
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
    `}function ii(e){if(Q(e))return null;let t;if(typeof e==`string`)t=e;else if(e&&typeof e==`object`)try{t=JSON.stringify(e,null,2)}catch{return null}else if(typeof e==`number`||typeof e==`boolean`)t=String(e);else return null;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Echoed</div>
            <pre class="tc-detail-content">${t}</pre>
        </div>
    `}function ai(e){return Q(e)||typeof e!=`number`?null:u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Result</div>
            <div class="tc-status-row">
                <span class="tc-kv-badge">${e}</span>
            </div>
        </div>
    `}function oi(e){if(typeof e!=`object`||!e||Q(e))return null;let t=typeof e.iso==`string`?e.iso:null,n=typeof e.human==`string`?e.human:null,r=typeof e.timezone==`string`?e.timezone:null,i=typeof e.local_iso==`string`?e.local_iso:null,a=typeof e.local_human==`string`?e.local_human:null,o=typeof e.local_timezone==`string`?e.local_timezone:null,s=typeof e.utc_offset==`string`?e.utc_offset:null;return!t&&!i?null:u`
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
    `}function si(e){if(typeof e!=`object`||!e||Q(e)||e.ignored!==!0)return null;let t=typeof e.reason==`string`?e.reason:``;return u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Ignored</div>
            <div class="tc-status-row">
                <span class="tc-kv-badge">ignored</span>
                ${t&&u`<span class="tc-kv-meta">${t}</span>`}
            </div>
        </div>
    `}function ci(e,t,n,r){if(t==null)return null;switch(e){case`shell`:case`shell_exec`:return Kr(t);case`fs_read`:return qr(t,n);case`fs_write`:case`workspace_write`:case`fs_edit`:return Jr(t);case`fs_grep`:return Yr(t);case`fs_glob`:return Xr(t);case`fs_list`:return Zr(t);case`http_get`:return Qr(t,n,r);case`invoke_agent`:return $r(t,n,r);case`send_message`:return ei(t);case`read_messages`:case`read_session`:case`read_subagent_session`:return ti(t,n,{...r,tool:e});case`list_agents`:return ni(t);case`list_my_sessions`:return ri(t);case`ignore_message`:return si(t);case`echo`:return ii(t);case`math`:return ai(t);case`datetime`:return oi(t);default:return null}}var li=500,ui=200;function di(e,t){return typeof e==`string`?e.length<=t?e:e.slice(0,t)+`…`:``}var fi={fs_edit:[`old_string`,`new_string`],invoke_agent:[`task`],send_message:[`message`],ignore_message:[`reason`],echo:[`message`,`text`]};function pi(e,t){if(!t||typeof t!=`object`)return!1;let n=fi[e];if(!n)return!1;for(let e of n){let n=t[e];if(typeof n==`string`&&n.length>ui)return!0}return!1}function mi(e){if(e==null)return``;if(e<1e3)return e+`ms`;if(e<6e4)return(e/1e3).toFixed(1)+`s`;let t=Math.floor(e/6e4),n=Math.round(e%6e4/1e3);return t+`m `+n+`s`}function hi(e){if(e==null)return``;if(typeof e==`string`)try{let t=JSON.parse(e);return JSON.stringify(t,null,2)}catch{return e}return JSON.stringify(e,null,2)}function gi(e){if(e==null)return 0;let t=typeof e==`string`?e:JSON.stringify(e);return new Blob([t]).size}function _i(e,t){if(!t)return null;switch(e){case`shell`:case`shell_exec`:if(t.command)return u`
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
                        <pre class="tc-detail-content tc-code-block">${di(t.old_string,ui)}</pre>
                    </div>
                `}
                ${t.new_string&&u`
                    <div class="tc-detail-section">
                        <div class="tc-detail-label">Replace with</div>
                        <pre class="tc-detail-content tc-code-block">${di(t.new_string,ui)}</pre>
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
                        <pre class="tc-detail-content">${di(t.task,ui)}</pre>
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
                        <pre class="tc-detail-content">${di(t.message,ui)}</pre>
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
                    ${e?u`<pre class="tc-detail-content">${di(e,ui)}</pre>`:u`<div class="tc-detail-footer">no reason given</div>`}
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
                    <pre class="tc-detail-content">${di(t.message||t.text||``,ui)}</pre>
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
            `}}let n=hi(t);return n?u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Parameters</div>
            <pre class="tc-detail-content">${n}</pre>
        </div>
    `:null}function vi({params:e}){let t=hi(e);return t?u`
        <div class="tc-detail-section">
            <div class="tc-detail-label">Parameters (raw)</div>
            <pre class="tc-detail-content">${t}</pre>
        </div>
    `:null}function yi({tool:e,params:t,panelRef:n}){let a=i(!1);r(()=>{Dr(n?.current,`pre.tc-code-block`)});let o=_i(e,t);return o?pi(e,t)?u`
        ${a.value?u`<${vi} params=${t} />`:o}
        <div class="tc-detail-rawtoggle">
            <button class="tc-show-more" onClick=${e=>{e.stopPropagation(),a.value=!a.value}}>
                ${a.value?`Hide raw params`:`View raw params`}
            </button>
        </div>
    `:o:null}function bi({result:e,isFail:t,showFull:n,label:r,blockedTarget:i}){let a=hi(e);if(!a)return null;let o=a.length>li,s=!n.value&&o?a.slice(0,li)+`…`:a,c=n.value?` tc-detail-expanded`:``;return u`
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
    `}function xi({tool:e,params:t,result:n,isFail:a,isCancelled:o,showFull:s,panelRef:c}){let l=i(!1);if(r(()=>{Dr(c?.current,`pre.tc-code-block`)}),n==null&&!a)return null;let d=a&&typeof n==`object`&&n&&typeof n.target==`string`&&n.target.length>0?n.target:null;if(a)return u`<${bi} result=${n} isFail=${!0}
            showFull=${s} label="Error" blockedTarget=${d} />`;if(o)return u`<${bi} result=${n} isFail=${!1}
            showFull=${s} label="Result (cancelled)" />`;let f=ci(e,n,t,{showFull:s});return f?u`
        ${l.value?u`<${bi} result=${n} isFail=${!1}
                showFull=${s} label="Result (raw)" />`:f}
        <div class="tc-detail-rawtoggle">
            <button class="tc-show-more" onClick=${e=>{e.stopPropagation(),l.value=!l.value}}>
                ${l.value?`Hide raw`:`View raw`}
            </button>
        </div>
    `:u`<${bi} result=${n} isFail=${!1}
            showFull=${s} label="Result" />`}function Si({tool:e,params:t,status:n,result:a,id:o,sourceAgent:c,durationMs:l}){let d=i(!1),f=i(!1),p=e=>{e.stopPropagation(),d.value=!d.value},m=s(null);r(()=>{d.value&&Dr(m.current,`pre.tc-code-block`)});let h=Vr(e,t),g=h.length>80?h.slice(0,80)+`…`:h,_=n===`running`,v=n===`fail`,y=n===`done`,b=n===`cancelled`,x=e===`send_message`,S=v?`tc-fail`:y?`tc-done`:b?`tc-cancelled`:`tc-running`,C=mi(l),w=a==null?0:gi(a),ee=w>=100?Hr(w):``;return u`
        <div class="tc-row ${S} ${x?`tc-dm`:``} ${d.value?`tc-open`:``}" role="button" tabindex="0"
             aria-expanded=${d.value}
             onClick=${p} onKeyDown=${e=>{e.target===e.currentTarget&&(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),p(e))}}>
            <div class="tc-header">
                <span class="chev tc-chevron" aria-hidden="true"></span>
                <span class="tc-name">${e}</span>
                ${g&&u`<span class="tc-summary">${g}</span>`}
                <span class="tc-spacer"></span>
                ${ee&&u`<span class="tc-result-size">${ee}</span>`}
                ${C&&u`<span class="tc-duration">${C}</span>`}
                ${_&&u`<span class="tc-status-badge tc-badge-running"><span class="tc-spinner" aria-hidden="true"></span>running</span>`}
                ${v&&u`<span class="tc-status-badge tc-badge-fail">failed</span>`}
                ${b&&u`<span class="tc-status-badge tc-badge-cancelled">cancelled</span>`}
                ${y&&u`<span class="tc-status-badge tc-badge-done">done</span>`}
            </div>
            ${d.value&&u`
                <div class="tc-detail" ref=${m}
                     onClick=${e=>e.stopPropagation()}>
                    ${u`<${yi} tool=${e} params=${t}
                        panelRef=${m} />`}
                    ${u`<${xi} tool=${e} params=${t}
                        result=${a} isFail=${v} isCancelled=${b}
                        showFull=${f} panelRef=${m} />`}
                </div>
            `}
        </div>
    `}function Ci({children:e,count:t}){return t<=1?e:u`
        <div class="tc-group">
            <div class="tc-group-label">${t} tool calls</div>
            ${e}
        </div>
    `}function wi(e,t){return e?e.length<=t?e:e.slice(0,t)+`...`:``}function Ti(e){switch(e){case`system`:return`cd-role-system`;case`user`:return`cd-role-user`;case`assistant`:return`cd-role-assistant`;case`tool`:return`cd-role-tool`;default:return``}}function Ei(e){return e==null?`--`:Number(e).toLocaleString()}function Di({msg:e,index:t}){let n=i(!1),r=e.role||`unknown`,a=e.content||``,o=e.tool_calls&&e.tool_calls.length>0,s=!!e.tool_call_id,c=wi(a,120),l=`[${t}] ${r}`;if(s&&(l+=` (tool_result)`),o){let t=e.tool_calls.map(e=>e.function?.name||`?`).join(`, `);l+=` -> ${t}`}return u`
        <div class="cd-msg" role="button" tabindex="0" aria-expanded=${n.value}
             onClick=${e=>{e.stopPropagation(),n.value=!n.value}}
             onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),e.stopPropagation(),n.value=!n.value)}}>
            <div class="cd-msg-header">
                <span class="chev cd-msg-chevron ${n.value?`chev--open`:``}" aria-hidden="true"></span>
                <span class="cd-msg-role ${Ti(r)}">${r}</span>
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
    `}function Oi({messages:e,toolNames:t,totalTokens:n,systemTokens:r,historyMessageCount:a,agentName:o,agentId:s}){let c=i(!1),l=e=>{e.stopPropagation(),c.value=!c.value},d=Array.isArray(e)?e.length:0,f=o?`Context sent to LLM (${o})`:`Context sent to LLM`;return u`
        <div class="cd-row" role="button" tabindex="0" aria-expanded=${c.value}
             onClick=${l} onKeyDown=${e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),l(e))}}>
            <div class="cd-header">
                <span class="chev cd-chevron ${c.value?`chev--open`:``}" aria-hidden="true"></span>
                <span class="tag cd-icon">Debug</span>
                <span class="cd-title">${f}</span>
                <span class="cd-stats">
                    ${Ei(n)} tokens, ${d} messages, ${(t||[]).length} tools
                </span>
            </div>
            ${c.value&&u`
                <div class="cd-detail" onClick=${e=>e.stopPropagation()}>
                    <!-- Token breakdown -->
                    <div class="cd-section">
                        <div class="cd-section-label">Token breakdown</div>
                        <div class="cd-token-grid">
                            <span class="cd-token-label">System prompt:</span>
                            <span class="cd-token-value">${Ei(r)}</span>
                            <span class="cd-token-label">History messages:</span>
                            <span class="cd-token-value">${a}</span>
                            <span class="cd-token-label">Total estimated:</span>
                            <span class="cd-token-value cd-token-total">${Ei(n)}</span>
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
                                <${Di} key=${t} msg=${e} index=${t} />
                            `)}
                        </div>
                    </div>
                </div>
            `}
        </div>
    `}async function ki(e,t){try{await g(`/approvals/${e}`,{decision:t})}catch(e){throw console.error(`[resolveApproval] failed:`,e),e}}function Ai(e){return`approval-`+e}function ji({approvalId:e,tool:t,params:n}){let r=i(null),a=i(!1),o=async t=>{if(!r.value){r.value=t,a.value=!1;try{await ki(e,t)}catch{r.value=null,a.value=!0}}},s=r.value!==null,c=_i(t,n),l=JSON.stringify(n,null,2),d=Ai(e)+`-title`;return u`
        <section class="approval-card" id=${Ai(e)} tabindex="-1"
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
    `}function Mi(e){return typeof e==`string`&&e.endsWith(`...`)}function Ni({runId:e,summary:t,truncated:n}={}){return e?typeof n==`boolean`?n:Mi(t):!1}function Pi({jobSessionUuid:e}={}){return typeof e==`string`&&e.length>0?e:null}function Fi(e,t){return typeof t==`string`&&t.length>0?t:e||``}var Ii=150;function Li(e){if(!e)return``;try{return new Date(e).toLocaleTimeString(void 0,{hour:`2-digit`,minute:`2-digit`})}catch{return``}}function Ri(e){switch(e){case`success`:return`Completed`;case`error`:return`Failed`;case`cancelled`:return`Cancelled`;default:return`Finished`}}function zi({jobName:e,status:t,summary:n,ts:a,runId:o,truncated:s,jobSessionUuid:c,jobSessionId:d}){let f=i(!1),p=i(null),m=i(!1),h=n&&n.length>Ii,g=!h||f.value;r(()=>{if(!f.value||p.value!==null||m.value||!Ni({runId:o,summary:n,truncated:s}))return;m.value=!0;let e=!1;return it(o).then(t=>{e||(p.value=Fi(n,t&&t.response))}).catch(()=>{e||(p.value=n||``)}).finally(()=>{e||(m.value=!1)}),()=>{e=!0}},[f.value,o,n,s]);let _=p.value==null?n:p.value,v=`job-card--${t||`success`}`,y=Li(a),b=Ri(t),x=()=>{f.value=!f.value},S=Pi({jobSessionUuid:c}),C=e=>{e.stopPropagation(),S&&J(S,{logPrefix:`job-card`})},w=_?l(_):``;return u`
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
                                ${n.slice(0,Ii)}...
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
    `}var Bi=200;function Vi(e){if(e==null)return``;if(e<1e3)return e+`ms`;if(e<6e4)return(e/1e3).toFixed(1)+`s`;let t=Math.floor(e/6e4),n=Math.round(e%6e4/1e3);return t+`m `+n+`s`}function Hi(e){switch(e){case`done`:return`Completed`;case`fail`:return`Failed`;case`cancelled`:return`Cancelled`;default:return`Completed`}}function Ui({name:e,task:t,status:n,toolCount:r,durationMs:a,sessionId:o,summary:s}){let c=i(!1),l=`sa-card--${n||`done`}`,d=Hi(n),f=Vi(a),p=s&&s.length>Bi,m=!c.value&&p?s.slice(0,Bi)+`…`:s;return u`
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
                    <button class="btn btn-quiet sa-card-view-btn" type="button" onClick=${e=>{e.stopPropagation(),o&&fe(o)}}>
                        Open subagent session
                    </button>
                </div>
            `}
        </div>
    `}function Wi(e){let t=O.value.filter((t,n)=>n!==e);O.value=t,Dn(x.value,t)}function Gi(){let e=O.value;return e.length===0?null:u`
        <div id="message-queue">
            ${e.map((e,t)=>u`
                <div class="queued-msg">
                    <span class="tag queued-msg-label">Queued</span>
                    <span class="queued-msg-text">${e.text}</span>
                    <button class="icon-btn queued-msg-remove" type="button"
                            title="Remove from queue" aria-label="Remove queued message"
                            onClick=${()=>Wi(t)}><${Xt} /></button>
                </div>
            `)}
        </div>
    `}async function Ki(e,t){let n=t?.sessionId||x.value,r=L.value;if(!r)return n?qe(e=>[...e,{id:A(),type:`error`,text:`Select an agent before sending a message.`}],n):console.warn(`[startRun] rejected: no agent or session selected`),!1;if(!n)return console.warn(`[startRun] rejected: no session selected`),!1;if(k(n).length>0)return!1;let i=new Date().toISOString(),a={id:A(),type:`user`,role:`user`,text:e,ts:i};oe(n,e,a,[{id:A(),type:`thinking`,pending:!0}]);try{let i=await nt({session_id:n,agent_id:r,input:{type:`text`,text:e}});n&&i?.run_id&&(S(n,a.id,i.run_id),!t?.queued&&!z.value&&O.value.length>0&&await qi(O.value[0],n))}catch(e){re(n,{messageId:a.id}),qe(t=>[...t.filter(e=>e.type!==`thinking`),{id:A(),type:`error`,text:`Failed to start run: ${e.error?.message||e.message||e.status||`unknown error`}`}],n),console.error(`[startRun] failed:`,e)}return!0}async function qi(e,t){let n=O.value;if(n[0]!==e)return!1;let r=await Ki(e.text,{sessionId:t,queued:!0}),i=O.value,a=An(i,e,r);if(a===i){let i=An(n,e,r);return i===n?!1:(Dn(t,i),!0)}return O.value=a,Dn(t,a),!z.value&&a.length>0&&await qi(a[0],t),!0}function Ji(e){let t=e.current.value.trim();if(!t||!x.value||!L.value)return;let n=x.value;if(!(!z.value&&k(n).length>0)){if(e.current.value=``,e.current.style.height=`auto`,Tn(n),z.value){let r=[...O.value,{text:t}];O.value=r,Dn(n,r),e.current.focus();return}Ki(t)}}async function Yi(){if(z.value)try{await at(z.value)}catch{}}function Xi(e){e.style.height=`auto`,e.style.height=Math.min(e.scrollHeight,150)+`px`}function Zi(){let e=s(null),t=R.value.length>0,n=!!x.value,i=!!L.value,a=t&&i&&n,o=!!z.value,c=R.value.find(e=>e.id===L.value)?.name,l=i?c?`Message ${c}`:`Send a message`:`Select an agent to send a message`,d=x.value;return r(()=>{let t=e.current;t&&(t.value=Cn(d),Xi(t));let n=En(d),r=jn({restoredQueue:n,activeRunId:z.value,activeAgentId:L.value});n.length>0&&(O.value=n),r.drain&&qi(r.head,d).catch(e=>{console.error(`[queue] mount drain failed:`,e)})},[d]),u`
        <div id="input-area">
            <div class="input-container">
                <textarea id="prompt" ref=${e} rows="1"
                          placeholder=${l}
                          aria-label="Message input"
                          aria-describedby="prompt-hint"
                          disabled=${!a}
                          onKeyDown=${t=>{t.key===`Enter`&&!t.shiftKey&&(t.preventDefault(),Ji(e))}}
                          onInput=${()=>{let t=e.current;t&&(Xi(t),wn(d,t.value))}}></textarea>
                <div class="composer-actions">
                    <span class="composer-hint" id="prompt-hint">${a?o?`Enter queues this message for after the current run`:`Enter to send, Shift+Enter for a new line`:``}</span>
                    ${o?u`<button id="cancel-run" class="btn btn-stop" type="button"
                                       title="Stop the current run" aria-label="Stop run"
                                       onClick=${Yi}><${Qt} />Stop run</button>`:u`<button id="send" class="btn btn-primary" type="button" disabled=${!a}
                                       title="Send (Enter)" aria-label="Send message"
                                       onClick=${()=>Ji(e)}><${Zt} />Send</button>`}
                </div>
            </div>
        </div>
    `}var Qi=[`a[href]`,`button:not([disabled])`,`input:not([disabled])`,`select:not([disabled])`,`textarea:not([disabled])`,`summary`,`[tabindex]:not([tabindex="-1"])`].join(`,`),$i=[];function ea(e){if(e){$i.push(document.activeElement),e.focus({preventScroll:!0});return}let t=$i.pop();t&&typeof t.focus==`function`&&document.contains(t)&&t.focus({preventScroll:!0})}function ta(e){return Array.from(e.querySelectorAll(Qi)).filter(e=>e.getClientRects().length>0)}function na(e,t){if(e.key!==`Tab`||!t)return!1;let n=ta(t);if(n.length===0)return e.preventDefault(),!0;let r=n[0],i=n[n.length-1],a=document.activeElement;return e.shiftKey&&(a===r||a===t||!t.contains(a))?(e.preventDefault(),i.focus(),!0):!e.shiftKey&&(a===i||!t.contains(a))?(e.preventDefault(),r.focus(),!0):!1}function ra(e){return t=>{if(t.key===`Escape`){t.stopPropagation(),e();return}na(t,t.currentTarget.querySelector(`[role="dialog"]`))}}var ia=()=>E(`/agents`),aa=e=>g(`/agents`,e),oa=(e,t)=>v(`/agents/${e}`,t),sa=e=>d(`/agents/${e}`),ca=e=>g(`/agents/${e}/default`),la={"claude-opus-4-7":{name:`Claude Opus 4.7`,provider:`anthropic`},"claude-opus-4-6":{name:`Claude Opus 4.6`,provider:`anthropic`},"claude-sonnet-4-6":{name:`Claude Sonnet 4.6`,provider:`anthropic`},"claude-sonnet-4-5":{name:`Claude Sonnet 4.5`,provider:`anthropic`},"claude-haiku-4-5":{name:`Claude Haiku 4.5`,provider:`anthropic`},"gpt-5.4":{name:`GPT-5.4`,provider:`openai`},"gpt-5.4-mini":{name:`GPT-5.4 mini`,provider:`openai`},"gpt-5.4-nano":{name:`GPT-5.4 nano`,provider:`openai`},"gpt-4.1":{name:`GPT-4.1`,provider:`openai`},"gpt-4.1-mini":{name:`GPT-4.1 mini`,provider:`openai`},"gpt-4.1-nano":{name:`GPT-4.1 nano`,provider:`openai`},"gpt-4o":{name:`GPT-4o`,provider:`openai`},"gpt-4o-mini":{name:`GPT-4o mini`,provider:`openai`},"o4-mini":{name:`o4-mini`,provider:`openai`},o3:{name:`o3`,provider:`openai`},"o3-mini":{name:`o3-mini`,provider:`openai`},"grok-4.20":{name:`Grok 4.20`,provider:`xai`},"grok-4-fast":{name:`Grok 4 Fast`,provider:`xai`},"grok-3":{name:`Grok 3`,provider:`xai`},"grok-3-mini":{name:`Grok 3 mini`,provider:`xai`},"deepseek-chat":{name:`DeepSeek Chat (V3)`,provider:`deepseek`},"deepseek-reasoner":{name:`DeepSeek Reasoner (R1)`,provider:`deepseek`},"mistral-large-latest":{name:`Mistral Large`,provider:`mistral`},"mistral-medium-latest":{name:`Mistral Medium`,provider:`mistral`},"mistral-small-latest":{name:`Mistral Small`,provider:`mistral`},"codestral-latest":{name:`Codestral`,provider:`mistral`},"ministral-8b-latest":{name:`Ministral 8B`,provider:`mistral`},"open-mistral-nemo":{name:`Mistral Nemo`,provider:`mistral`},"llama-3.3-70b-versatile":{name:`Llama 3.3 70B`,provider:`groq`},"llama-3.1-8b-instant":{name:`Llama 3.1 8B (Instant)`,provider:`groq`},"deepseek-r1-distill-llama-70b":{name:`DeepSeek R1 Distill (70B)`,provider:`groq`},"qwen-2.5-32b":{name:`Qwen 2.5 32B`,provider:`groq`},"qwen2.5-coder:32b":{name:`Qwen 2.5 Coder 32B`,provider:`ollama`},"deepseek-r1:7b":{name:`DeepSeek R1 7B`,provider:`ollama`},"llama3.3:70b":{name:`Llama 3.3 70B`,provider:`ollama`},"deepseek/deepseek-r1":{name:`DeepSeek R1`,provider:`openrouter`},"deepseek/deepseek-chat-v3-0324":{name:`DeepSeek Chat v3`,provider:`openrouter`},"anthropic/claude-haiku-5.5":{name:`Claude Haiku 5.5`,provider:`openrouter`},"z-ai/glm-5.2":{name:`GLM 5.2`,provider:`openrouter`},"z-ai/glm-5.1":{name:`GLM 5.1`,provider:`openrouter`},"minimax/minimax-m2.7":{name:`MiniMax M2.7`,provider:`openrouter`},"xiaomi/mimo-v2-pro":{name:`MiMo v2-pro`,provider:`openrouter`},"moonshotai/kimi-k2.6":{name:`Kimi K2.6`,provider:`openrouter`},"google/gemma-4-31b-it":{name:`Gemma 4 31B`,provider:`openrouter`}},ua=`claude-opus-4-7,claude-sonnet-4-6,claude-haiku-4-5,claude-opus-4-6,gpt-5.4,gpt-5.4-mini,gpt-5.4-nano,gpt-4.1,gpt-4.1-mini,gpt-4o,gpt-4o-mini,o4-mini,o3,grok-4.20,grok-4-fast,grok-3-mini,deepseek-chat,deepseek-reasoner,mistral-large-latest,mistral-small-latest,codestral-latest,llama-3.3-70b-versatile,llama-3.1-8b-instant,deepseek-r1-distill-llama-70b,qwen2.5-coder:32b,deepseek-r1:7b,llama3.3:70b,anthropic/claude-haiku-5.5,z-ai/glm-5.2,deepseek/deepseek-r1,deepseek/deepseek-chat-v3-0324,z-ai/glm-5.1,minimax/minimax-m2.7,xiaomi/mimo-v2-pro,moonshotai/kimi-k2.6,google/gemma-4-31b-it`.split(`,`);function da(e){if(!e)return``;let t=la[e];return t?t.name:e}function fa(e){if(!e)return`unknown`;let t=la[e];return t?t.provider:e.includes(`/`)?`openrouter`:e.includes(`:`)?`ollama`:e.startsWith(`claude`)?`anthropic`:e.startsWith(`gpt`)||/^o\d/.test(e)?`openai`:e.startsWith(`grok`)?`xai`:e.startsWith(`deepseek-`)?`deepseek`:e.startsWith(`mistral-`)||e.startsWith(`codestral-`)||e.startsWith(`ministral-`)||e.startsWith(`open-mistral-`)||e.startsWith(`open-mixtral-`)?`mistral`:e.startsWith(`llama-`)?`groq`:e.startsWith(`gemini-`)?`google`:`unknown`}var pa={anthropic:`Anthropic`,openai:`OpenAI`,openrouter:`OpenRouter`,xai:`xAI`,deepseek:`DeepSeek`,mistral:`Mistral`,groq:`Groq`,ollama:`Ollama`,google:`Google`,unknown:`Custom`};function ma(e){return e?pa[e]?pa[e]:pa[fa(e)]:pa.unknown}function ha({modelId:e,provider:t}){let n=t||fa(e),r=pa[n]||pa.unknown;return u`
        <span class="model-provider-badge model-provider-badge--${n}"
              title=${`Provider: ${r}`}>${r}</span>
    `}function ga({value:e,defaultValue:t,showBadge:n=!0}){let r=e&&e.trim?e.trim():e,i=!!r&&r!==t,a=r||t;if(!a)return u`<span class="model-display model-display--muted">unknown</span>`;let o=da(a),s=o===a?a:`${o} (${a})`;return i?u`
            <span class="model-display" title=${s}>
                <span class="model-override-pill" title="Per-run override">override</span>
                <span class="model-name">${o}</span>
                ${n&&u`<${ha} modelId=${a} />`}
            </span>
        `:u`
        <span class="model-display model-display--default" title=${s}>
            <span class="model-default-label">Default</span>
            <span class="model-name">${o}</span>
            ${n&&u`<${ha} modelId=${a} />`}
        </span>
    `}function _a({value:e,defaultValue:t}){let n=e&&e.trim?e.trim():e,r=!!n&&n!==t,i=n||t;return i?r?u`
            <span class="model-display">
                <span class="model-override-pill" title="Per-run override">override</span>
                <${ha} provider=${i} />
            </span>
        `:u`
        <span class="model-display model-display--default">
            <span class="model-default-label">Default</span>
            <${ha} provider=${i} />
        </span>
    `:u`<span class="model-display model-display--muted">unknown</span>`}function va(e){return e===`Enter`||e===` `}function ya(e){return!e||typeof e.key!=`string`||e.defaultPrevented?!1:va(e.key)}function ba(e){return!(!e||e.defaultPrevented)}function xa(e,t){let n=!!e,r=!!t;return n===r?{}:{debug_mode:r}}var Sa=`Emits a snapshot of the context window sent to the LLM on every turn, rendered below the chat. Applies from the next run.`;function Ca(e){return`Each ${e} applies only when the agent is on that provider; the others are ignored.`}var wa=`Optional cheaper model for compaction summaries and episodic memory. Set provider and model together, or neither.`,Ta=[`minimal`,`low`,`medium`,`high`];function Ea(e){return e==null?`inherit`:e===0?`disable`:`custom`}function Da(e){return e==null||e===``?`inherit`:`custom`}function Oa({label:e,agentValue:t,mode:n,draft:r}){return u`
        <div class="settings-row">
            <label class="settings-label">${e}</label>
            <div class="agent-tristate">
                <select class="settings-select agent-tristate-mode"
                        value=${n.value}
                        onChange=${e=>{n.value=e.target.value,n.value!==`custom`&&(r.value=``)}}>
                    <option value="inherit">Inherit (server default)</option>
                    <option value="disable">Disable (0)</option>
                    <option value="custom">Custom</option>
                </select>
                ${n.value===`custom`&&u`
                    <input class="settings-input agent-tristate-value"
                           type="number" min="0" step="1024"
                           placeholder="tokens"
                           value=${r.value}
                           onInput=${e=>{r.value=e.target.value}} />
                `}
            </div>
        </div>
    `}function ka({label:e,mode:t,value:n}){return u`
        <div class="settings-row">
            <label class="settings-label">${e}</label>
            <div class="agent-tristate">
                <select class="settings-select agent-tristate-mode"
                        value=${t.value}
                        onChange=${e=>{t.value=e.target.value,t.value!==`custom`&&(n.value=``)}}>
                    <option value="inherit">Inherit (server default)</option>
                    <option value="custom">Custom</option>
                </select>
                ${t.value===`custom`&&u`
                    <select class="settings-select agent-tristate-value"
                            value=${n.value}
                            onChange=${e=>{n.value=e.target.value}}>
                        <option value="">choose...</option>
                        ${Ta.map(e=>u`<option value=${e} key=${e}>${e}</option>`)}
                    </select>
                `}
            </div>
        </div>
    `}async function Aa(){try{let e=await ia();ze(e.agents||e||[])}catch(e){console.error(`[agents] fetch failed:`,e)}}function ja({agent:e,onClose:t}){let n=i(e.description||``),r=i(e.model||``),a=i(e.posture||``),o=i(e.provider||``),s=i(`keep`),c=i(``),l=i(Ea(e.thinking_budget_tokens)),d=i(e.thinking_budget_tokens&&e.thinking_budget_tokens>0?String(e.thinking_budget_tokens):``),f=i(Da(e.reasoning_effort)),p=i(e.reasoning_effort||``),m=i(Ea(e.gemini_thinking_budget)),h=i(e.gemini_thinking_budget&&e.gemini_thinking_budget>0?String(e.gemini_thinking_budget):``),g=i(e.summary_provider||``),_=i(e.summary_model||``),v=i(!!e.debug_mode),y=i(!1),b=i(``),x=B.value.model||``,S=B.value.provider||``,C=B.value.llm_providers||[],w=()=>{let t={};n.value!==(e.description||``)&&(t.description=n.value),(r.value||``)!==(e.model||``)&&(t.model=r.value||``),(a.value||``)!==(e.posture||``)&&(t.posture=a.value||``),(o.value||``)!==(e.provider||``)&&(t.provider=o.value||``),s.value===`set`&&c.value.trim()?t.telegram_token=c.value.trim():s.value===`remove`&&(t.telegram_token=``);let i=e.thinking_budget_tokens;if(l.value===`inherit`)i!=null&&(t.clear_thinking_budget_tokens=!0);else if(l.value===`disable`)i!==0&&(t.thinking_budget_tokens=0);else if(l.value===`custom`){let e=parseInt(d.value,10);!isNaN(e)&&e>=0&&e!==i&&(t.thinking_budget_tokens=e)}let u=e.reasoning_effort||null;f.value===`inherit`?u!=null&&(t.clear_reasoning_effort=!0):f.value===`custom`&&p.value&&p.value!==u&&(t.reasoning_effort=p.value);let y=e.gemini_thinking_budget;if(m.value===`inherit`)y!=null&&(t.clear_gemini_thinking_budget=!0);else if(m.value===`disable`)y!==0&&(t.gemini_thinking_budget=0);else if(m.value===`custom`){let e=parseInt(h.value,10);!isNaN(e)&&e>=0&&e!==y&&(t.gemini_thinking_budget=e)}let b=e.summary_provider||``,x=(g.value||``).trim();x!==b&&(x===``?t.clear_summary_provider=!0:t.summary_provider=x);let S=e.summary_model||``,C=(_.value||``).trim();return C!==S&&(C===``?t.clear_summary_model=!0:t.summary_model=C),Object.assign(t,xa(e.debug_mode,v.value)),t},ee=async()=>{y.value=!0,b.value=``;try{let n=w();if(Object.keys(n).length===0){t();return}await oa(e.id,n),await Aa(),t()}catch(e){b.value=e.error?.message||e.message||`Save failed`}finally{y.value=!1}},te=e=>{e.target===e.currentTarget&&t()},T=!!e.has_telegram;return u`
        <div class="settings-overlay open" onClick=${te} onKeyDown=${ra(t)}>
            <div class="settings-modal agent-edit-modal" role="dialog" aria-modal="true"
                 aria-labelledby="agent-edit-title" tabindex="-1" ref=${ea}>
                <h2 id="agent-edit-title">${e.name} settings</h2>

                <div class="settings-row">
                    <label class="settings-label">Description</label>
                    <input class="settings-input" type="text"
                           placeholder="optional"
                           value=${n.value}
                           onInput=${e=>{n.value=e.target.value}} />
                </div>

                <div class="settings-row">
                    <label class="settings-label">Model</label>
                    <input class="settings-input" type="text"
                           list="agent-model-suggestions"
                           placeholder=${x||`server default`}
                           value=${r.value}
                           onInput=${e=>{r.value=e.target.value}} />
                    <datalist id="agent-model-suggestions">
                        ${ua.map(e=>u`<option value=${e} />`)}
                    </datalist>
                    <span class="settings-effective">
                        Effective: <${ga} value=${r.value.trim()} defaultValue=${x} />
                    </span>
                    <span class="settings-hint">Leave empty to use server default.</span>
                </div>

                <div class="settings-row">
                    <label class="settings-label">Provider</label>
                    <select class="settings-select"
                            value=${o.value}
                            onChange=${e=>{o.value=e.target.value}}>
                        <option value="">Default (${ma(S||`openai`)})</option>
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                        <option value="openrouter">OpenRouter</option>
                    </select>
                    <span class="settings-effective">
                        Effective: <${_a} value=${o.value} defaultValue=${S||`openai`} />
                    </span>
                </div>

                <div class="settings-row">
                    <label class="settings-label">Posture</label>
                    <select class="settings-select"
                            value=${a.value}
                            onChange=${e=>{a.value=e.target.value}}>
                        <option value="">Server default (${B.value.posture||`guarded`})</option>
                        <option value="full_control">full_control</option>
                        <option value="guarded">guarded</option>
                        <option value="autonomous">autonomous</option>
                    </select>
                </div>

                <div class="agent-edit-section-divider"></div>
                <div class="agent-edit-section-title">Reasoning and thinking</div>

                <span class="settings-hint">${Ca(`row`)}</span>

                <!-- No per-row hints: the tri-state option labels already read
                     "Inherit (server default)" / "Disable (0)" / "Custom". -->
                <${Oa}
                    label="Anthropic thinking budget"
                    agentValue=${e.thinking_budget_tokens}
                    mode=${l}
                    draft=${d} />

                <${ka}
                    label="OpenAI reasoning effort"
                    mode=${f}
                    value=${p} />

                <${Oa}
                    label="Gemini thinking budget"
                    agentValue=${e.gemini_thinking_budget}
                    mode=${m}
                    draft=${h} />

                <div class="agent-edit-section-divider"></div>
                <div class="agent-edit-section-title">Summary</div>

                <span class="settings-hint">
                    ${wa} Leave both empty to use the server default.
                </span>

                <div class="settings-row">
                    <label class="settings-label">Summary provider</label>
                    <select class="settings-select"
                            value=${g.value}
                            onChange=${e=>{g.value=e.target.value}}>
                        <option value="">Use server default</option>
                        ${(C.length>0?C:[`openai`,`anthropic`,`openrouter`,`gemini`]).map(e=>{let t=ma(e);return u`<option value=${e} key=${e}>${t===`Custom`?e:t}</option>`})}
                    </select>
                </div>

                <div class="settings-row">
                    <label class="settings-label">Summary model</label>
                    <input class="settings-input" type="text"
                           list="agent-model-suggestions"
                           placeholder="(use server default)"
                           value=${_.value}
                           onInput=${e=>{_.value=e.target.value}} />
                </div>

                <div class="agent-edit-section-divider"></div>
                <div class="agent-edit-section-title">Debug</div>

                <div class="settings-row">
                    <label class="settings-label">Context-window inspection</label>
                    <label class="settings-toggle">
                        <input type="checkbox"
                               checked=${v.value}
                               onChange=${e=>{v.value=e.target.checked}} />
                        <span>${v.value?`enabled`:`disabled`}</span>
                    </label>
                    <span class="settings-hint">${Sa}</span>
                </div>

                <div class="agent-edit-section-divider"></div>
                <div class="agent-edit-section-title">Telegram bot</div>

                <div class="settings-row">
                    <label class="settings-label">Token</label>
                    <div class="settings-info-row-header settings-info-row-header--wrap">
                        <span class="settings-info-row-value">
                            ${T?`configured (token hidden)`:`not configured`}
                        </span>
                        <select class="settings-select agent-tristate-mode"
                                value=${s.value}
                                onChange=${e=>{s.value=e.target.value,e.target.value!==`set`&&(c.value=``)}}>
                            <option value="keep">Keep</option>
                            <option value="set">${T?`Replace`:`Set`}</option>
                            ${T&&u`<option value="remove">Remove</option>`}
                        </select>
                    </div>
                    ${s.value===`set`&&u`
                        <input class="settings-input" type="password"
                               autocomplete="off"
                               placeholder="paste bot token..."
                               value=${c.value}
                               onInput=${e=>{c.value=e.target.value}} />
                    `}
                    <span class="settings-hint">
                        ${T?`The stored token is never displayed.`:`Set a bot token to give this agent its own Telegram bot.`}
                        ${` `}Takes effect after a daemon restart.
                    </span>
                </div>

                ${b.value&&u`<div class="inline-error">${b.value}</div>`}

                <div class="settings-footer">
                    <button class="settings-cancel" onClick=${t}>Cancel</button>
                    <button class="settings-save" onClick=${ee} disabled=${y.value}>
                        ${y.value?`...`:`Save`}
                    </button>
                </div>
            </div>
        </div>
    `}function Ma({agent:e,isActive:t,onEdit:n}){let r=i(``),a=i(!1),o=i(null),s=B.value.model||``,c=B.value.provider||``;return u`
        <div class="agent-card ${t?`active`:``}"
             role="option"
             tabindex="0"
             aria-label=${`Select agent `+e.name}
             aria-selected=${t?`true`:`false`}
             onClick=${t=>{ba(t)&&zt(e.id)}}
             onKeyDown=${t=>{t.target===t.currentTarget&&ya(t)&&(t.preventDefault(),zt(e.id))}}>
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
                    <button class="agent-card-btn" onClick=${async t=>{t&&t.stopPropagation();try{await ca(e.id),await Aa()}catch(e){r.value=e.error?.message||e.message||`Failed`}}}>Make default</button>
                `}
                ${a.value?u`
                        <button class="agent-card-btn agent-card-btn--danger agent-card-btn--confirm" onClick=${async t=>{t&&t.stopPropagation(),o.value&&=(clearTimeout(o.value),null),a.value=!1;try{if(await sa(e.id),await Aa(),e.id===L.value){let e=R.value.find(e=>e.is_default)||R.value[0]||null;e?zt(e.id):(L.value=null,M.value=null)}}catch(e){r.value=e.error?.message||e.message||`Delete failed`}}}>Confirm delete</button>
                        <button class="agent-card-btn" onClick=${e=>{e&&e.stopPropagation(),o.value&&=(clearTimeout(o.value),null),a.value=!1}}>Cancel</button>
                    `:u`<button class="agent-card-btn agent-card-btn--danger" onClick=${e=>{e&&e.stopPropagation(),a.value=!0,o.value=setTimeout(()=>{a.value=!1},3e3)}}>Delete</button>`}
            </div>
        </div>
    `}function Na(){let e=i(``),t=i(``),n=i(!1),a=i(null);r(()=>{X.value===`agents`&&Aa()},[X.value]);let o=st(e.value),s=(e.value||``).trim(),c=s!==``&&o!==s,l=async()=>{let r=st(e.value);if(!r){(e.value||``).trim()===``?t.value=`Agent name is required`:t.value=`Agent name must contain at least one letter or digit`;return}let i=ot(r);if(i){t.value=i.message;return}t.value=``,n.value=!0;try{let t=await aa({name:r});t.id||console.warn(`[agents] POST /agents returned no id for agent:`,r,t),e.value=``,await Aa()}catch(e){t.value=e.error?.message||e.message||`Failed to create agent`}finally{n.value=!1}};return u`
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
                ${R.value.length===0?u`<div class="empty-state">No agents</div>`:R.value.map(e=>u`
                        <${Ma} key=${e.id} agent=${e}
                                      isActive=${e.id===L.value}
                                      onEdit=${e=>{a.value=e}} />
                    `)}
            </div>

            ${a.value&&u`
                <${ja}
                    agent=${a.value}
                    onClose=${()=>{a.value=null}} />
            `}
        </div>
    `}var Pa=e=>E(`/agents/${e}/workspace`),Fa=(e,t,n)=>v(`/agents/${e}/workspace/${t}`,{content:n}),Ia=e=>g(`/agents/${e}/workspace/open`,{}),La=[`personality`,`goals`,`memories`,`user`];async function Ra(){if(!L.value){V.value=null;return}try{let e=await Pa(L.value);V.value=e.files||e}catch(e){e.status===404||e.error?.code===`NOT_FOUND`?V.value=`unavailable`:V.value=`error`}}function za({agentId:e,doOpen:t}){let n=i(!1),r=i(null),a=async()=>{if(!(n.value||!e)){n.value=!0,r.value=null;try{await t(e),r.value={kind:`ok`,text:`Opened`},setTimeout(()=>{r.value?.kind===`ok`&&(r.value=null)},2e3)}catch(e){let t=e?.error?.code,n=e?.error?.message||e?.message||`Failed to open workspace`,i=n;t===`NOT_CONFIGURED`?i=`Workspace dir not configured`:t===`WORKSPACE_PATH_MISSING`?i=`Workspace path is missing on disk`:t===`LAUNCHER_FAILED`&&(i=`Failed to launch file explorer`),r.value={kind:`err`,text:i,full:n}}finally{n.value=!1}}};return u`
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
    `}function Ba({agentId:e,filename:t,content:n}){let a=i(n||``),o=i(``),s=i(!1);return r(()=>{a.value=n||``},[n]),u`
        <div class="ws-file">
            <div class="ws-file-label">${t}</div>
            <textarea class="ws-textarea"
                      rows="6"
                      value=${a.value}
                      onInput=${e=>{a.value=e.target.value}}></textarea>
            <div class="ws-file-actions">
                <button class="ws-save" onClick=${async()=>{if(!s.value){s.value=!0,o.value=``;try{await Fa(e,t,a.value),o.value=`Saved`,setTimeout(()=>{o.value=``},2e3),await Ra()}catch(e){o.value=`Error: `+(e.error?.message||e.message||`save failed`)}finally{s.value=!1}}}} disabled=${s.value}>
                    ${s.value?`Saving...`:`Save`}
                </button>
                ${o.value&&u`
                    <span class="ws-flash ${o.value.startsWith(`Error`)?`err`:`ok`}">
                        ${o.value}
                    </span>
                `}
            </div>
        </div>
    `}function Va(){return r(()=>{X.value===`workspace`&&Ra()},[X.value,L.value]),L.value?V.value===null?u`<div class="loading-state">Loading...</div>`:V.value===`unavailable`?u`<div class="ws-notice">Workspace not configured for this agent</div>`:V.value===`error`?u`<div class="ws-notice ws-notice--error">The workspace could not be loaded. Close this view and open it again to retry.</div>`:u`
        <div>
            <${za}
                agentId=${L.value}
                doOpen=${Ia} />
            ${La.map(e=>u`
                <${Ba}
                    key=${e}
                    agentId=${L.value}
                    filename=${e}
                    content=${V.value[e+`.md`]||V.value[e]||``} />
            `)}
        </div>
    `:u`<div class="ws-notice">No agent selected</div>`}var Ha=I.jobs;function Ua(){return I.getJobMutationGeneration()}function Wa(e,t){I.replaceJobs(e,t)}function Ga(e){I.createOptimisticJob(e)}function Ka(e,t){I.confirmOptimisticJobCreate(e,t)}function qa(e){I.rollbackOptimisticJobCreate(e)}function Ja(e){I.cancelOptimisticJob(e)}function Ya(e,t){I.confirmOptimisticJobCancel(e,t)}function Xa(e){I.rollbackOptimisticJobCancel(e)}var Za=()=>E(`/jobs`),Qa=e=>g(`/jobs`,e),$a=e=>d(`/jobs/${e}`),eo=0,to=[{label:`1m`,cron:`* * * * *`,desc:`Every minute`},{label:`5m`,cron:`*/5 * * * *`,desc:`Every 5 minutes`},{label:`15m`,cron:`*/15 * * * *`,desc:`Every 15 minutes`},{label:`30m`,cron:`*/30 * * * *`,desc:`Every 30 minutes`},{label:`1h`,cron:`0 * * * *`,desc:`Every hour`},{label:`6h`,cron:`0 */6 * * *`,desc:`Every 6 hours`},{label:`12h`,cron:`0 */12 * * *`,desc:`Every 12 hours`},{label:`1d`,cron:`0 0 * * *`,desc:`Daily at midnight`}];function no(e){return e===`pending`||e===`active`}function ro(e){let t=e.status||`active`;return e.terminal_reason?`${t} (${e.terminal_reason.replaceAll(`_`,` `)})`:t}function io(e){return e.retry_count?`${e.retry_count} dispatch ${e.retry_count===1?`retry`:`retries`}`:``}function ao(e){if(!e)return``;let t=to.find(t=>t.cron===e.trim());return t?t.desc:e.trim().split(/\s+/).length===5?e:`Invalid cron (need 5 fields)`}function oo(e){let t=e=>String(e).padStart(2,`0`);return`${e.getFullYear()}-${t(e.getMonth()+1)}-${t(e.getDate())}T${t(e.getHours())}:${t(e.getMinutes())}`}function so(){let e=new Date(Date.now()+5*6e4);return e.setSeconds(0,0),oo(e)}function co(){let e=new Date;return e.setSeconds(0,0),oo(e)}async function lo(){let e=Ua();try{let t=await Za();Wa(t.jobs||t||[],e)}catch(e){console.error(`[jobs] fetch failed:`,e)}}function uo(){let e=i(`recurring`),t=i(``),n=i(so()),a=i(``),o=i(L.value||``),s=i(``),c=i(``),l=i(!1),d=i(!1);r(()=>{X.value===`jobs`&&lo()},[X.value]),r(()=>{o.value=L.value||``},[L.value]);let f=ao(t.value),p=e.value===`once`?!!n.value:!!t.value.trim(),m=!!o.value&&p&&!!a.value.trim(),h=async()=>{if(!m)return;s.value=``,c.value=``,l.value=!0;let r=null;try{let i;if(e.value===`once`){let e=new Date(n.value);if(isNaN(e.getTime())){s.value=`Invalid date/time. Please select a valid date.`,l.value=!1;return}i={type:`once`,run_at:e.toISOString()}}else i={type:`recurring`,cron:t.value.trim()};let u={agent_id:o.value,schedule:i,prompt:a.value.trim()};r=`optimistic-job-`+ ++eo,Ga({id:r,...u,status:`pending`,next_run_at:null,last_run_at:null});let f=await Qa(u);Ka(r,f),r=null,t.value=``,a.value=``,d.value=!1,n.value=so(),c.value=e.value===`once`?`Job scheduled (one-time).`:`Recurring job created.`,setTimeout(()=>{c.value=``},4e3)}catch(e){r&&qa(r);let t=e.error?.message||e.message||``;s.value=t||`Failed to create job. Check that all fields are filled and the schedule is valid.`}finally{l.value=!1}},g=async e=>{s.value=``,Ja(e);try{Ya(e,await $a(e))}catch(t){Xa(e),t.status===409&&await lo(),s.value=t.error?.message||t.message||`Failed to cancel job`}};return u`
        <div>
            <div class="jobs-form">
                <select class="jobs-select" aria-label="Agent that runs the job" value=${o.value}
                        onChange=${e=>{o.value=e.target.value}}>
                    ${R.value.map(e=>u`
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
                        ${to.map(e=>u`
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
                           min=${co()}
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

            ${Ha.value.length===0?u`<div class="jobs-empty">No scheduled jobs</div>`:Ha.value.map(e=>u`
                    <div class="job-item">
                        <div class="job-prompt">${e.prompt||e.task||`(no prompt)`}</div>
                        <div class="job-meta">
                            <span>${ao(e.schedule?.cron)||(e.schedule?.type===`once`?`Once at `+ur(e.schedule.run_at):JSON.stringify(e.schedule))}</span>
                            ${e.next_run_at&&u`<span>Next: ${ur(e.next_run_at)}</span>`}
                            ${e.last_run_at&&u`<span>Last run: ${ur(e.last_run_at)}</span>`}
                            ${io(e)&&u`<span>${io(e)}</span>`}
                            ${e.last_error&&u`<span class="job-last-error">Last error: ${e.last_error}</span>`}
                        </div>
                        <span class="tag job-status job-status-${e.status||`active`}">${ro(e)}</span>
                        ${no(e.status||`active`)&&!e.optimistic&&u`
                            <button class="job-cancel" onClick=${()=>g(e.id)}>Cancel</button>
                        `}
                    </div>
                `)}
        </div>
    `}var fo=(e,t=50)=>E(`/audit?session_id=${e}&limit=${t}`),po=50;async function mo(e){if(!x.value){H.value=null;return}try{let t=await fo(x.value,e);H.value=t.events||t||[]}catch{H.value=[]}}function ho(){let e=i(po),t=i(!1);r(()=>{X.value===`audit`&&(e.value=po,mo(po))},[X.value,x.value]);let n=async()=>{t.value=!0;try{let t=e.value+po;e.value=t,await mo(t)}catch(e){console.error(`[AuditTab] loadMore failed:`,e)}finally{t.value=!1}};if(!x.value)return u`<div class="empty-state">No session selected</div>`;if(H.value===null)return u`<div class="loading-state">Loading...</div>`;if(H.value.length===0)return u`<div class="empty-state">No audit events</div>`;let a=H.value.length>=e.value;return u`
        <div>
            ${H.value.map((e,t)=>u`
                <div class="audit-event" key=${e.id||`audit-${e.timestamp||``}-${t}`}>
                    <span class="audit-tool">${e.tool||e.action||`unknown`}</span>
                    <span class="${e.decision===`deny`?`audit-deny`:e.decision===`error`?`audit-error`:`audit-allow`}">
                        ${e.decision===`deny`?`denied`:e.decision===`error`?`error`:`allowed`}
                    </span>
                    ${e.timestamp&&u`<span class="audit-time">${ur(e.timestamp)}</span>`}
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
    `}var go=50,_o={completed:`ok`,failed:`fail`,cancelled:`off`,running:`busy`,queued:`idle`},vo={user:`user`,scheduled:`scheduled`,subagent:`subagent`,dm:`dm`,notification:`notif`,telegram:`telegram`},yo={chat:`chat`,dm:`dm`,subagent:`sub`,job:`job`,notification:`notif`,telegram:`tg`};function bo(e){if(e==null)return`--`;if(e<1e3)return e+`ms`;if(e<6e4)return(e/1e3).toFixed(1)+`s`;let t=Math.floor(e/6e4),n=Math.round(e%6e4/1e3);return t+`m`+(n>0?n+`s`:``)}function xo(e){return e==null?`--`:e>=1e4?(e/1e3).toFixed(0)+`k`:e>=1e3?(e/1e3).toFixed(1)+`k`:String(e)}function So(e){if(!e)return``;let t=Date.now()-new Date(e).getTime();if(t<0)return`just now`;let n=Math.floor(t/1e3);if(n<60)return n+`s ago`;let r=Math.floor(n/60);if(r<60)return r+`m ago`;let i=Math.floor(r/60);return i<24?i+`h ago`:Math.floor(i/24)+`d ago`}function Co(){let e=i([]),t=i(!1),n=i(``),a=async()=>{if(!L.value){e.value=[];return}t.value=!0,n.value=``;try{let t=await rt(L.value,go);e.value=t.runs||[]}catch(t){console.error(`[RunsTab] fetch failed:`,t),n.value=t.error?.message||t.message||`Failed to load runs`,e.value=[]}finally{t.value=!1}};return r(()=>{X.value===`runs`&&a()},[X.value,L.value,Ue.value]),L.value?t.value&&e.value.length===0?u`<div class="loading-state">Loading runs...</div>`:n.value?u`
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
                    <${mn} />
                </button>
            </div>
            <div class="runs-tab-list">
                ${e.value.map(e=>u`
                    <div class="runs-tab-row runs-tab-row--${e.status||`unknown`}"
                         key=${e.run_id}
                         role="button" tabindex="0"
                         onClick=${()=>e.session_id&&J(e.session_id)}
                         onKeyDown=${t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),e.session_id&&J(e.session_id))}}
                         title=${`Run `+e.run_id.slice(0,8)+` | Session `+(e.session_id||``).slice(0,8)}>
                        <div class="runs-tab-row-top">
                            <span class="lamp lamp--${_o[e.status]||`idle`}" aria-hidden="true"></span>
                            <span class="runs-tab-status">${e.status||`unknown`}</span>
                            <span class="runs-tab-trigger runs-tab-trigger--${e.trigger||`user`}">
                                ${vo[e.trigger]||e.trigger||`user`}
                            </span>
                            <span class="runs-tab-session-type">
                                ${yo[e.session_type]||e.session_type||``}
                            </span>
                            <span class="runs-tab-time">${So(e.ts)}</span>
                        </div>
                        <div class="runs-tab-row-bottom">
                            <span class="runs-tab-duration">${bo(e.duration_ms)}</span>
                            <span class="runs-tab-tools">${e.tool_call_count==null?``:e.tool_call_count+` tools`}</span>
                            <span class="runs-tab-tokens">
                                ${e.usage?xo(e.usage.prompt_tokens)+` in / `+xo(e.usage.completion_tokens)+` out`+(typeof e.usage.reasoning_tokens==`number`&&e.usage.reasoning_tokens>0?` (+`+xo(e.usage.reasoning_tokens)+` reasoning)`:``)+(typeof e.usage.cache_read_input_tokens==`number`&&e.usage.cache_read_input_tokens>0?` (`+xo(e.usage.cache_read_input_tokens)+` cached)`:``):``}
                            </span>
                        </div>
                    </div>
                `)}
            </div>
        </div>
    `:u`<div class="runs-tab-empty">No agent selected</div>`}function wo(e,t=50,n=null){let r=`/agents/${e}/timeline?limit=${t}`;return n&&(r+=`&before=${encodeURIComponent(n)}`),E(r)}var To=50,Eo={run_started:`started`,run_completed:`completed`,run_failed:`failed`,run_cancelled:`cancelled`,run_ended:`ended`,tool_call:`tool`,message_received:`message`,message_sent:`sent`,marker:`marker`},Do={chat:`chat`,dm:`dm`,subagent:`sub`,job:`job`,notification:`notif`,telegram:`tg`,episodic:`epis`};function Oo(e){if(!e)return``;let t=Date.now()-new Date(e).getTime();if(t<0)return`just now`;let n=Math.floor(t/1e3);if(n<60)return n+`s ago`;let r=Math.floor(n/60);if(r<60)return r+`m ago`;let i=Math.floor(r/60);return i<24?i+`h ago`:Math.floor(i/24)+`d ago`}function ko(e){return e?new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}):``}function Ao(e){if(!e)return``;let t=new Date(e),n=new Date,r=new Date;return r.setDate(r.getDate()-1),t.toDateString()===n.toDateString()?`Today`:t.toDateString()===r.toDateString()?`Yesterday`:t.toLocaleDateString([],{weekday:`short`,month:`short`,day:`numeric`})}function jo(){let e=i([]),t=i(!1),n=i(!1),a=i(``),o=i(!1),s=i(null),c=async(r=!1)=>{if(!L.value){e.value=[];return}r?n.value=!0:t.value=!0,a.value=``;try{let t=r?s.value:null,n=await wo(L.value,To,t),i=n.events||[];r?e.value=[...e.value,...i]:e.value=i,o.value=n.pagination?.has_more||!1,s.value=n.pagination?.next_before||null}catch(t){console.error(`[TimelineTab] fetch failed:`,t),a.value=t.error?.message||t.message||`Failed to load timeline`,r||(e.value=[])}finally{t.value=!1,n.value=!1}};if(r(()=>{X.value===`timeline`&&c(!1)},[X.value,L.value]),!L.value)return u`<div class="tl-empty">No agent selected</div>`;if(t.value&&e.value.length===0)return u`<div class="loading-state">Loading timeline...</div>`;if(a.value)return u`
            <div>
                <div class="tl-error">${a.value}</div>
                <button class="btn btn-quiet tl-retry" type="button" onClick=${()=>c(!1)}>Retry</button>
            </div>
        `;if(e.value.length===0)return u`<div class="tl-empty">No activity yet</div>`;let l=new Set;{let t=``;for(let n of e.value){let e=Ao(n.timestamp);e!==t&&(l.add(n),t=e)}}return u`
        <div class="tl-tab">
            <div class="tl-header">
                <span class="tl-count">${e.value.length} event${e.value.length===1?``:`s`}</span>
                <button class="icon-btn tl-refresh" type="button" onClick=${()=>c(!1)}
                        disabled=${t.value} title="Refresh" aria-label="Refresh timeline">
                    <${mn} />
                </button>
            </div>
            <div class="tl-list">
                ${e.value.map((e,t)=>{let n=Ao(e.timestamp),r=l.has(e),i=e.event_type===`tool_call`,a=e.event_type===`run_started`||e.event_type===`run_completed`||e.event_type===`run_failed`||e.event_type===`run_cancelled`||e.event_type===`run_ended`,o=e.metadata?.tool_name,s=e.event_type+`-`+e.timestamp+`-`+(e.run_id||``)+`-`+t+(o?`-`+o:``);return u`
                        ${r&&u`
                            <div class="tl-date-group" key=${`g-`+n}>${n}</div>
                        `}
                        <div class="tl-event tl-event--${e.event_type}${i?` tl-event--indent`:``}${a?` tl-event--run`:``}"
                             key=${s}
                             role="button" tabindex="0"
                             onClick=${()=>J(e.session_id)}
                             onKeyDown=${t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),J(e.session_id))}}
                             title=${`Session `+(e.session_id||``).slice(0,8)+(e.run_id?` | Run `+e.run_id.slice(0,8):``)}>
                            <span class="tl-time">${ko(e.timestamp)}</span>
                            <span class="tl-icon tl-icon--${e.event_type}" aria-hidden="true"></span>
                            <span class="tl-session-badge tl-session-badge--${e.session_type||`chat`}">
                                ${Do[e.session_type]||e.session_type||`chat`}
                            </span>
                            <span class="tl-event-label">${Eo[e.event_type]||e.event_type}</span>
                            <span class="tl-ago">${Oo(e.timestamp)}</span>
                        </div>
                        ${e.summary&&u`
                            <div class="tl-summary${i?` tl-summary--indent`:``}"
                                 onClick=${()=>J(e.session_id)}>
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
    `}var Mo=[{id:`workspace`,label:`Workspace`},{id:`timeline`,label:`Timeline`},{id:`runs`,label:`Runs`},{id:`audit`,label:`Audit`},{id:`agents`,label:`Agents`},{id:`jobs`,label:`Jobs`}];function No({tab:e}){return e===`agents`?u`<${Na} />`:e===`workspace`?u`<${Va} />`:e===`runs`?u`<${Co} />`:e===`jobs`?u`<${uo} />`:e===`audit`?u`<${ho} />`:e===`timeline`?u`<${jo} />`:null}function Po(){let e=Y.value;Y.value=null;let t=e=>e&&e.getClientRects().length>0,n=Array.from(document.querySelectorAll(`[data-opens-view="${e}"]`)).find(t)||[document.querySelector(`.topbar [aria-controls="sidebar"]`)].find(t);n&&n.focus({preventScroll:!0})}function Fo(e){e.key!==`Escape`||e.isComposing||e.target.closest(`textarea, input, select, [contenteditable="true"]`)||(e.stopPropagation(),Po())}function Io(e){Y.value!==e&&Zn(e)}function Lo(e){let t=Mo.findIndex(t=>`panel-tab-`+t.id===e.target.id),n=t>=0?t:Mo.findIndex(e=>e.id===X.value),r=-1;if(e.key===`ArrowRight`?r=(n+1)%Mo.length:e.key===`ArrowLeft`?r=(n-1+Mo.length)%Mo.length:e.key===`Home`?r=0:e.key===`End`&&(r=Mo.length-1),r<0)return;e.preventDefault(),Io(Mo[r].id);let i=document.getElementById(`panel-tab-`+Mo[r].id);i&&i.focus()}function Ro(){if(!Y.value)return null;let e=X.value;return u`
        <aside id="panel" class="open" aria-label="Inspector"
               onKeyDown=${Fo}>
            <div class="panel-header">
                <div class="panel-tabs" role="tablist" aria-label="Inspector views"
                     onKeyDown=${Lo}>
                    ${Mo.map(t=>u`
                        <button class="panel-tab ${e===t.id?`active`:``}" type="button"
                                key=${t.id}
                                role="tab"
                                id=${`panel-tab-`+t.id}
                                aria-selected=${e===t.id}
                                aria-controls="panel-body"
                                tabindex=${e===t.id?0:-1}
                                onClick=${()=>Io(t.id)}>${t.label}</button>
                    `)}
                </div>
                <button class="icon-btn panel-close-btn" type="button"
                        title="Close inspector" aria-label="Close inspector"
                        onClick=${Po}><${Xt} /></button>
            </div>
            <div class="panel-body" id="panel-body" role="tabpanel"
                 aria-labelledby=${`panel-tab-`+e}>
                <${No} tab=${e} />
            </div>
        </aside>
    `}var zo=()=>E(`/auth/keys`),Bo=(e,t)=>v(`/auth/keys`,{provider:e,key:t}),Vo=e=>d(`/auth/keys/${e}`),Ho=[`openai`,`anthropic`,`openrouter`,`gemini`];function Uo({title:e,defaultOpen:t=!1,children:n}){let r=i(t);return u`
        <div class="settings-section">
            <button type="button" class="settings-section-toggle"
                    aria-expanded=${r.value}
                    onClick=${e=>{e.stopPropagation(),r.value=!r.value}}>
                <span class="chev settings-section-arrow ${r.value?`open`:``}" aria-hidden="true"></span>
                <span class="settings-section-title">${e}</span>
            </button>
            <div class="settings-section-body ${r.value?`open`:``}"
                 aria-hidden=${!r.value}>
                ${n}
            </div>
        </div>
    `}function Wo({label:e,value:t,desc:n}){return u`
        <div class="settings-info-row">
            <div class="settings-info-row-header">
                <span class="settings-info-row-label">${e}</span>
                <span class="settings-info-row-value">${t}</span>
            </div>
            ${n&&u`<span class="settings-hint">${n}</span>`}
        </div>
    `}function $({label:e,desc:t,children:n}){return u`
        <div class="settings-info-row">
            <div class="settings-info-row-header settings-info-row-header--wrap">
                <span class="settings-info-row-label">${e}</span>
                ${n}
            </div>
            ${t&&u`<span class="settings-hint">${t}</span>`}
        </div>
    `}function Go(){let e=i([]),t=i(null),n=i(``),a=i(!1),o=i(``),s=async()=>{try{let t=await zo();e.value=t.keys||[]}catch(e){console.error(`[auth] list keys failed:`,e)}};r(()=>{s()},[]);let c=async e=>{if(n.value.trim()){a.value=!0,o.value=``;try{await Bo(e,n.value.trim()),n.value=``,t.value=null,await s()}catch(e){o.value=e.error?.message||e.message||`Failed to save key`}finally{a.value=!1}}},l=async e=>{try{await Vo(e),await s()}catch(e){o.value=e.error?.message||e.message||`Failed to remove key`}};return u`
        <div class="settings-row">
            <label class="settings-label">API Keys</label>
            ${Ho.map(r=>{let i=e.value.find(e=>e.provider===r),o=i?.configured,s=i?.source||`none`,d=i?.key||``;return t.value===r?u`
                        <div class="api-key-row" key=${r}>
                            <span class="api-key-provider">${r}</span>
                            <input class="settings-input" type="password"
                                   autocomplete="off"
                                   placeholder="Paste API key..."
                                   value=${n.value}
                                   onInput=${e=>{n.value=e.target.value}}
                                   onKeyDown=${e=>{e.key===`Enter`&&c(r)}} />
                            <div class="api-key-actions">
                                <button class="api-key-btn save" onClick=${()=>c(r)}
                                        disabled=${a.value}>
                                    ${a.value?`...`:`Save`}
                                </button>
                                <button class="api-key-btn" onClick=${()=>{t.value=null,n.value=``}}>
                                    Cancel
                                </button>
                            </div>
                        </div>
                    `:u`
                    <div class="api-key-row" key=${r}>
                        <span class="api-key-provider">${r}</span>
                        <span class="api-key-value ${o?`set`:`unset`}">
                            ${o?d:`not configured`}
                        </span>
                        ${o&&s===`secrets`&&u`
                            <span class="api-key-source">stored</span>
                        `}
                        <div class="api-key-actions">
                            <button class="api-key-btn" onClick=${()=>{t.value=r,n.value=``}}>
                                ${o?`Change`:`Set`}
                            </button>
                            ${o&&s===`secrets`&&u`
                                <button class="api-key-btn remove" onClick=${()=>l(r)}>Remove</button>
                            `}
                        </div>
                    </div>
                `})}
            ${o.value&&u`<div class="inline-error">${o.value}</div>`}
        </div>
    `}function Ko({open:e,onClose:t}){let n=i(!1),a=i(``),o=i(``),s=i(``),c=i(``),l=i(``),d=i(``),f=i(``),p=i(``),m=i(``),h=i(!0),g=i(``),_=i(``),v=i(``),y=i(``),b=i(``),x=i(``),S=i(``),C=i(``),w=i(!0),ee=i(!1),te=i(``),T=i(``),ne=i(!0),re=i(!1),E=i(``),ie=i(!1),ae=i(!1),D=i(!1),O=i(``);if(r(()=>{if(e){let e=B.value,t=e.context||{},r=e.session||{},i=e.tools||{},u=e.llm||{},D=u.anthropic||{},k=u.openai||{},A=u.gemini||{};a.value=t.strategy||`truncate`,o.value=t.max_input_tokens==null?``:String(t.max_input_tokens),s.value=t.compact_trigger_pct==null?``:String(t.compact_trigger_pct),c.value=t.compact_retain_pct==null?``:String(t.compact_retain_pct),l.value=t.summary_model||``,d.value=t.summary_provider||``,f.value=r.max_messages==null?``:String(r.max_messages),p.value=r.max_context_tokens==null?``:String(r.max_context_tokens),m.value=r.idle_timeout_secs==null?``:String(r.idle_timeout_secs),h.value=r.auto_archive==null||r.auto_archive,g.value=r.archive_ttl_secs==null?``:String(r.archive_ttl_secs),_.value=i.shell_policy||`sandboxed`,v.value=i.sandbox_root||`.`,y.value=i.timeout_secs==null?``:String(i.timeout_secs),b.value=i.max_output_bytes==null?``:String(i.max_output_bytes),x.value=e.model||``,S.value=e.provider||``,C.value=D.thinking_budget_tokens==null?``:String(D.thinking_budget_tokens),w.value=D.prompt_cache_enabled==null||!!D.prompt_cache_enabled,ee.value=!1,te.value=k.reasoning_effort||``,T.value=A.thinking_budget==null?``:String(A.thinking_budget),ne.value=A.cache_enabled==null||!!A.cache_enabled,re.value=!1,E.value=A.cache_ttl_seconds==null?``:String(A.cache_ttl_seconds);let oe=R.value.find(e=>e.id===L.value);ie.value=!!(oe&&oe.debug_mode),ae.value=!1,n.value=!1,O.value=``}},[e]),!e)return null;let k=B.value,A=k.context||{},oe=k.session||{},se=k.logging||{},ce=k.tools||{},j=k.llm||{},M=j.anthropic||{},le=j.openai||{},N=j.gemini||{},P=async()=>{D.value=!0,O.value=``,n.value=!1;let e={},r={};a.value&&a.value!==(A.strategy||``)&&(r.strategy=a.value);let i=parseInt(o.value,10);!isNaN(i)&&i!==A.max_input_tokens&&(r.max_input_tokens=i);let u=parseFloat(s.value);!isNaN(u)&&u!==A.compact_trigger_pct&&(r.compact_trigger_pct=u);let se=parseFloat(c.value);!isNaN(se)&&se!==A.compact_retain_pct&&(r.compact_retain_pct=se),l.value!==(A.summary_model||``)&&(r.summary_model=l.value),d.value!==(A.summary_provider||``)&&(r.summary_provider=d.value),Object.keys(r).length>0&&(e.context=r);let j={},P=parseInt(f.value,10);!isNaN(P)&&P!==oe.max_messages&&(j.max_messages=P);let ue=parseInt(p.value,10);!isNaN(ue)&&ue!==oe.max_context_tokens&&(j.max_context_tokens=ue);let de=parseInt(m.value,10);!isNaN(de)&&de!==oe.idle_timeout_secs&&(j.idle_timeout_secs=de),h.value!==oe.auto_archive&&(j.auto_archive=h.value);let fe=parseInt(g.value,10);!isNaN(fe)&&fe!==oe.archive_ttl_secs&&(j.archive_ttl_secs=fe),Object.keys(j).length>0&&(e.session=j);let pe={};_.value&&_.value!==(ce.shell_policy||``)&&(pe.shell_policy=_.value),v.value!==(ce.sandbox_root||``)&&(pe.sandbox_root=v.value);let me=parseInt(y.value,10);!isNaN(me)&&me!==ce.timeout_secs&&(pe.timeout_secs=me);let he=parseInt(b.value,10);!isNaN(he)&&he!==ce.max_output_bytes&&(pe.max_output_bytes=he),Object.keys(pe).length>0&&(e.tools=pe);let ge={},_e={},ve=parseInt(C.value,10);C.value!==``&&!isNaN(ve)&&ve!==M.thinking_budget_tokens&&(_e.thinking_budget_tokens=ve),ee.value&&w.value!==!!M.prompt_cache_enabled&&(_e.prompt_cache_enabled=w.value),Object.keys(_e).length>0&&(ge.anthropic=_e);let ye={},be=le.reasoning_effort||``;te.value!==be&&(ye.reasoning_effort=te.value),Object.keys(ye).length>0&&(ge.openai=ye);let xe={},Se=parseInt(T.value,10);T.value!==``&&!isNaN(Se)&&Se!==N.thinking_budget&&(xe.thinking_budget=Se),re.value&&ne.value!==!!N.cache_enabled&&(xe.cache_enabled=ne.value);let Ce=parseInt(E.value,10);E.value!==``&&!isNaN(Ce)&&Ce!==N.cache_ttl_seconds&&(xe.cache_ttl_seconds=Ce),Object.keys(xe).length>0&&(ge.gemini=xe),Object.keys(ge).length>0&&(e.llm=ge);let F=x.value.trim(),we=S.value.trim();if(F&&F!==(k.model||``)&&(e.model=F),we&&we!==(k.provider||``)&&(e.provider=we),Object.keys(e).length>0)try{await dt(e),await ft()}catch(e){let t=Array.isArray(e.errors)?e.errors.join(`; `):null;O.value=t||e.message||`Failed to save server settings`}if(ae.value&&L.value){let e=R.value.find(e=>e.id===L.value),t=xa(e&&e.debug_mode,ie.value);if(Object.keys(t).length>0)try{await oa(L.value,t);let e=await ia();e&&Array.isArray(e.agents)&&ze(e.agents)}catch(e){O.value=e.error?.message||e.message||`Failed to save debug mode`}}O.value||(n.value=!0),D.value=!1,O.value||setTimeout(()=>t(),600)},ue=e=>{e.target===e.currentTarget&&t()},de=ce.enabled||k.enabled_tools||[];return u`
        <div class="settings-overlay open" onClick=${ue} onKeyDown=${ra(t)}>
            <div class="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title"
                 tabindex="-1" ref=${ea}>
                <h2 id="settings-title">Settings</h2>
                <!-- Propagation caveats stated once here rather than repeated
                     per section: a server default that runs read takes effect on
                     the next run, except a Telegram-triggered one, which reads the
                     Gateway's alms.toml + env config and never this modal's values,
                     even after a restart. API keys are the exception: every run
                     re-resolves its key from the shared secrets store, so a key set,
                     changed or removed here takes effect on the next run on every
                     path, Telegram included (docs/api.md § 10.2). -->
                <p class="settings-subtitle">
                    Applies from the next run. Telegram-triggered runs pick up a new, changed or removed API key but none of the server defaults, not even after a restart: they use alms.toml and the environment.
                    Full reference: <code>docs/config.md</code>.
                </p>

                <!-- Security: API Keys -->
                <${Go} />

                <div class="settings-divider"></div>

                <!-- Per-run config overrides were removed in the #941
                     pivot. Per-agent values (model / provider / posture /
                     reasoning budgets) live on the agent record and are
                     edited from the Agents panel; server defaults are
                     edited below and propagate to the next run via
                     PATCH /settings. -->

                <!-- Debug (per-agent, #1003) — context-window inspection
                     toggle for the currently-active agent. PATCHes
                     /agents/{active}, not /settings. The full per-agent
                     config surface lives in the Agents panel; this row
                     is mirrored here as a discoverable shortcut for
                     the most common Debug-mode flow. -->
                <${Uo} key="debug" title="Debug" defaultOpen=${!1}>
                    <${$} label="Debug mode (active agent)"
                        desc=${Sa+` Applies to the selected agent only — same field as in the Agents panel.`}>
                        <label class="settings-toggle">
                            <input type="checkbox"
                                   checked=${ie.value}
                                   disabled=${!L.value}
                                   onChange=${e=>{ie.value=e.target.checked,ae.value=!0}} />
                            <span>${ie.value?`enabled`:`disabled`}</span>
                        </label>
                    <//>
                <//>

                <!-- Default LLM (server-level, editable, live).
                     Pre-PR-941 this row was a disabled-display of the per-run
                     model picker; PR-941 removed that path entirely, which
                     left no UI surface for the actual server-default model.
                     The section was restored as a persistence-only knob and
                     made live in #1148: the backend now rebuilds the shared
                     LlmClient the run path reads, so the next run picks the
                     pair up with no daemon restart. Same 600ms Saved! flash
                     as every other section. -->
                <${Uo} key="defaults" title="Default LLM (model / provider)" defaultOpen=${!0}>
                    <span class="settings-hint settings-section-desc">
                        Used by agents that don't set their own model or provider in the Agents panel.
                    </span>
                    <${$} label="Default LLM model"
                        desc="Any model id the provider accepts, e.g. claude-sonnet-4-6.">
                        <input class="settings-input settings-input-sm" type="text"
                               list="model-suggestions"
                               placeholder=${k.model||`model id`}
                               value=${x.value}
                               onInput=${e=>{x.value=e.target.value}} />
                        <span class="settings-effective">
                            <${ga} value=${x.value.trim()} defaultValue=${k.model} />
                        </span>
                    <//>
                    <${$} label="Default LLM provider"
                        desc="Needs a working API key — see API Keys above.">
                        <select class="settings-select settings-input-sm"
                                value=${S.value}
                                onChange=${e=>{S.value=e.target.value}}>
                            ${(k.llm_providers&&k.llm_providers.length>0?k.llm_providers:Ho).map(e=>{let t=ma(e);return u`<option value=${e} key=${e}>${t===`Custom`?e:t}</option>`})}
                        </select>
                    <//>
                    <datalist id="model-suggestions">
                        ${ua.map(e=>u`<option value=${e} key=${e}></option>`)}
                    </datalist>
                <//>

                <!-- Context (server-level, editable) -->
                <${Uo} key="ctx" title="Context" defaultOpen=${!1}>
                    <span class="settings-hint settings-section-desc">
                        How conversation history is fitted into the model's context window.
                    </span>
                    <!-- No hint on Strategy: the two option labels below already
                         say what each strategy does, and a hint here only restated
                         them a third time. -->
                    <${$} label="Strategy">
                        <select class="settings-select settings-input-sm"
                                value=${a.value}
                                onChange=${e=>{a.value=e.target.value}}>
                            <option value="truncate">truncate — drop oldest messages to fit budget</option>
                            <option value="compact">compact — summarise old + keep recent verbatim</option>
                        </select>
                    <//>
                    <${$} label="Max input tokens"
                        desc="Token budget per request. Set it to your model's context window.">
                        <input class="settings-input settings-input-sm" type="number" min="1" step="1000"
                               value=${o.value}
                               onInput=${e=>{o.value=e.target.value}} />
                    <//>
                    ${a.value===`compact`?u`
                    <${$} label="Compact trigger %"
                        desc="Compact once history fills this share of the budget. 0.50–0.95.">
                        <input class="settings-input settings-input-sm" type="number"
                               min="0.50" max="0.95" step="0.05"
                               value=${s.value}
                               onInput=${e=>{s.value=e.target.value}} />
                    <//>
                    <${$} label="Compact retain %"
                        desc="Recent history kept verbatim afterwards. 0.20–0.60, and at least 0.10 below the trigger.">
                        <input class="settings-input settings-input-sm" type="number"
                               min="0.20" max="0.60" step="0.05"
                               value=${c.value}
                               onInput=${e=>{c.value=e.target.value}} />
                    <//>
                    `:null}
                <//>

                <!-- Summary (server-level, editable) — controls BOTH the
                     in-loop compact-strategy compaction AND the post-run
                     episodic memory generation. Lifted out of the Context
                     section to make the dual-path scope obvious. -->
                <${Uo} key="summary" title="Summary" defaultOpen=${!1}>
                    <span class="settings-hint settings-section-desc">
                        ${wa} Agents can override both in the Agents panel.
                    </span>
                    <${$} label="Summary model">
                        <input class="settings-input settings-input-sm" type="text"
                               placeholder="use the agent's own LLM"
                               list="model-suggestions"
                               value=${l.value}
                               onInput=${e=>{l.value=e.target.value}} />
                        <span class="settings-effective">
                            <${ga} value=${l.value.trim()} defaultValue=${k.model} />
                        </span>
                    <//>
                    <${$} label="Summary provider">
                        <select class="settings-select settings-input-sm"
                                value=${d.value}
                                onChange=${e=>{d.value=e.target.value}}>
                            <option value="">Unset (use the agent's own LLM)</option>
                            ${(k.llm_providers&&k.llm_providers.length>0?k.llm_providers:Ho).map(e=>{let t=ma(e);return u`<option value=${e} key=${e}>${t===`Custom`?e:t}</option>`})}
                        </select>
                    <//>
                <//>

                <!-- Session (server-level, editable) -->
                <${Uo} key="sess" title="Session" defaultOpen=${!1}>
                    <span class="settings-hint settings-section-desc">
                        Not enforced yet: nothing reads these values, so no session is capped, archived or deleted because of them.
                    </span>
                    <${$} label="Max messages">
                        <input class="settings-input settings-input-sm" type="number" min="1"
                               value=${f.value}
                               onInput=${e=>{f.value=e.target.value}} />
                    <//>
                    <${$} label="Max context tokens"
                        desc="Must be at least the Context max input tokens above.">
                        <input class="settings-input settings-input-sm" type="number" min="1" step="1000"
                               value=${p.value}
                               onInput=${e=>{p.value=e.target.value}} />
                    <//>
                    <${$} label="Idle timeout (seconds)">
                        <input class="settings-input settings-input-sm" type="number" min="0"
                               value=${m.value}
                               onInput=${e=>{m.value=e.target.value}} />
                    <//>
                    <${$} label="Auto archive">
                        <label class="settings-toggle">
                            <input type="checkbox"
                                   checked=${h.value}
                                   onChange=${e=>{h.value=e.target.checked}} />
                            <span>${h.value?`enabled`:`disabled`}</span>
                        </label>
                    <//>
                    <${$} label="Archive TTL (seconds)">
                        <input class="settings-input settings-input-sm" type="number" min="0"
                               value=${g.value}
                               onInput=${e=>{g.value=e.target.value}} />
                    <//>
                <//>

                <!-- Tools (server-level, editable) -->
                <${Uo} key="tools" title="Tools" defaultOpen=${!1}>
                    <${$} label="Shell policy"
                        desc="sandboxed keeps the shell in the project root and, on Linux, under Landlock; unrestricted removes both, for every agent.">
                        <select class="settings-select settings-input-sm"
                                value=${_.value}
                                onChange=${e=>{_.value=e.target.value}}>
                            <option value="sandboxed">sandboxed</option>
                            <option value="unrestricted">unrestricted</option>
                        </select>
                    <//>
                    <${$} label="Sandbox root"
                        desc="Gateway runs are rooted at the project root, not here. A path that doesn't exist makes runs fail.">
                        <input class="settings-input settings-input-sm" type="text"
                               value=${v.value}
                               onInput=${e=>{v.value=e.target.value}} />
                    <//>
                    <!-- #112: this knob is validated and PATCHable but no tool
                         execution path reads it. Silence here would hide that a
                         value the operator sets does nothing. What *does* bound
                         each tool varies per tool and is documented in config.md;
                         this row only needs to say the knob is inert. -->
                    <${$} label="Tool timeout (seconds)"
                        desc="Not enforced yet — setting it has no effect.">
                        <input class="settings-input settings-input-sm" type="number" min="1"
                               value=${y.value}
                               onInput=${e=>{y.value=e.target.value}} />
                    <//>
                    <${$} label="Max output (bytes)"
                        desc="Not enforced yet — setting it has no effect.">
                        <input class="settings-input settings-input-sm" type="number" min="1"
                               value=${b.value}
                               onInput=${e=>{b.value=e.target.value}} />
                    <//>
                    <${Wo} label="Enabled tools" value=${`${de.length} tools`}
                        desc=${de.join(`, `)} />
                <//>

                <!-- LLM Providers (server-level, editable) — #809 / #804 Slice A -->
                <${Uo} key="llm" title="LLM Providers" defaultOpen=${!1}>
                    <span class="settings-hint settings-section-desc">
                        Reasoning and caching defaults. ${Ca(`block`)}
                    </span>

                    <h4 class="settings-llm-subhead">Anthropic</h4>
                    <${$} label="Thinking budget tokens"
                        desc="Extended-thinking budget. 0 turns it off; blank keeps the current value.">
                        <input class="settings-input settings-input-sm" type="number" min="0" step="1024"
                               placeholder=${M.thinking_budget_tokens==null?`unset`:String(M.thinking_budget_tokens)}
                               value=${C.value}
                               onInput=${e=>{C.value=e.target.value}} />
                    <//>
                    <${$} label="Prompt cache enabled"
                        desc="Caches the stable request prefix for 5 minutes.">
                        <label class="settings-toggle">
                            <input type="checkbox"
                                   checked=${w.value}
                                   onChange=${e=>{w.value=e.target.checked,ee.value=!0}} />
                            <span>${w.value?`enabled`:`disabled`}</span>
                        </label>
                    <//>

                    <h4 class="settings-llm-subhead">OpenAI / OpenRouter</h4>
                    <${$} label="Reasoning effort"
                        desc="Reasoning models only (o-series, GPT-5, Grok); dropped on any other model.">
                        <select class="settings-select settings-input-sm"
                                value=${te.value}
                                onChange=${e=>{te.value=e.target.value}}>
                            <option value="">Unset (no override)</option>
                            <option value="minimal">minimal</option>
                            <option value="low">low</option>
                            <option value="medium">medium</option>
                            <option value="high">high</option>
                        </select>
                    <//>

                    <h4 class="settings-llm-subhead">Gemini</h4>
                    <${$} label="Thinking budget"
                        desc="Extended-thinking budget. 0 turns it off; blank keeps the current value.">
                        <input class="settings-input settings-input-sm" type="number" min="0" step="1024"
                               placeholder=${N.thinking_budget==null?`unset`:String(N.thinking_budget)}
                               value=${T.value}
                               onInput=${e=>{T.value=e.target.value}} />
                    <//>
                    <${$} label="Cache enabled"
                        desc="Gemini context caching. Needs a 32k-token prefix; below that Gemini ignores it.">
                        <label class="settings-toggle">
                            <input type="checkbox"
                                   checked=${ne.value}
                                   onChange=${e=>{ne.value=e.target.checked,re.value=!0}} />
                            <span>${ne.value?`enabled`:`disabled`}</span>
                        </label>
                    <//>
                    <${$} label="Cache TTL (seconds)"
                        desc="Must be greater than 0.">
                        <input class="settings-input settings-input-sm" type="number" min="1" step="60"
                               placeholder=${N.cache_ttl_seconds==null?`300`:String(N.cache_ttl_seconds)}
                               value=${E.value}
                               onInput=${e=>{E.value=e.target.value}} />
                    <//>
                <//>

                <!-- Logging (server-level, read-only) -->
                <${Uo} key="log" title="Logging" defaultOpen=${!1}>
                    <!-- Read-only rows: label + value is the whole story, so the
                         per-row descriptions that only restated the label are gone. -->
                    <span class="settings-hint settings-section-desc">
                        Read-only — edit <code>alms.toml</code> and restart to change.
                    </span>
                    <${Wo} label="File logging" value=${se.file_enabled==null?`--`:se.file_enabled?`enabled`:`disabled`} />
                    <${Wo} label="File level" value=${se.file_level||`--`} />
                    <${Wo} label="Rotation" value=${se.rotation||`--`} />
                    <${Wo} label="Log directory" value=${se.log_dir||`default (data/logs/)`} />
                <//>

                <div class="settings-divider"></div>

                <!-- Server info (compact) -->
                <div class="settings-row">
                    <label class="settings-label">Server info</label>
                    <div class="settings-info">
                        <div>Version: <span class="settings-info-value">${k.version||`unknown`}</span></div>
                        <div>Base URL: <span class="settings-info-value">${k.base_url||`unknown`}</span></div>
                        <div>Stream timeout: <span class="settings-info-value">${k.stream_chunk_timeout_secs||180}s</span></div>
                    </div>
                </div>

                ${O.value&&u`
                    <div class="settings-error">
                        Failed to save server settings: ${O.value}
                    </div>
                `}

                <div class="settings-footer">
                    <button class="settings-cancel" onClick=${t}>Cancel</button>
                    <button class="settings-save" onClick=${P}
                            disabled=${D.value}>
                        ${D.value?`Saving...`:n.value?`Saved!`:`Apply`}
                    </button>
                </div>
            </div>
        </div>
    `}function qo({sessionId:e,onOpenSettings:t}){let n=ye(e);return n?u`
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
                    onClick=${Re}>
                <${Xt} />
            </button>
        </div>
    `:null}var Jo=`openrouter`;function Yo(e){let t=e&&e.keys;return Array.isArray(t)?t.some(e=>e&&e.configured===!0&&Ho.includes(e.provider)):!1}var Xo=`https://openrouter.ai/keys`;function Zo({onSaved:e,onSkip:t}){let n=i(``),a=i(``),o=i(!1),c=s(null);return r(()=>{c.current?.focus()},[]),u`
        <form class="onboard-card" onSubmit=${async t=>{t.preventDefault();let r=n.value.trim();if(r){o.value=!0,a.value=``;try{await Bo(Jo,r),n.value=``,e()}catch(e){a.value=e.error?.message||e.message||`Failed to save key`}finally{o.value=!1}}}}>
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
                    <a href=${Xo} target="_blank" rel="noopener noreferrer">Get a key</a>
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
    `}function Qo({stepLabel:e,keySaved:t}){let n=i(``),a=i(``),o=i(!1),c=s(null);return r(()=>{c.current?.focus()},[]),u`
        <form class="onboard-card" onSubmit=${async e=>{e.preventDefault();let t=n.value.trim();if(t){if(!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?$/.test(t)){a.value=`Invalid name: letters, digits, hyphens only (1-64 chars, no trailing hyphen)`;return}o.value=!0,a.value=``;try{let e=await aa({name:t,is_default:!0});ze((await ia()).agents||[]);let n=e.id||(R.value.find(e=>e.name===t)||{}).id;n?await zt(n):console.warn(`[onboarding] POST /agents returned no id for agent:`,t,e)}catch(e){a.value=e.error?.message||e.message||`Failed to create agent`}finally{o.value=!1}}}}>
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
    `}function $o(){let e=i(`probing`),t=i(!1),n=i(!1);return r(()=>{let n=!1,r=r=>{n||(e.value=r,r===`key`&&(t.value=!0))};return zo().then(e=>r(Yo(e)?`name`:`key`)).catch(e=>{console.warn(`[onboarding] GET /auth/keys failed:`,e),r(`key`)}),()=>{n=!0}},[]),e.value===`probing`?u`
            <div id="onboarding">
                <div class="onboard-card">
                    <h2>Welcome to ALMS</h2>
                    <p class="onboard-hint">Checking configuration...</p>
                </div>
            </div>
        `:u`
        <div id="onboarding">
            ${e.value===`key`?u`<${Zo}
                    onSaved=${()=>{n.value=!0,e.value=`name`}}
                    onSkip=${()=>{e.value=`name`}} />`:u`<${Qo}
                    stepLabel=${t.value?`Step 2 of 2`:null}
                    keySaved=${n.value} />`}
        </div>
    `}function es(e){if(!e)return``;if(e.status===`done`)return`Done`;if(e.status===`fail`)return`Failed`;if(e.status===`cancelled`)return`Cancelled`;let t=e.activity;if(!t||!t.kind)return`Starting…`;switch(t.kind){case`reasoning`:return`Reasoning…`;case`writing`:return`Writing…`;case`tool_start`:return t.tool?`Using ${t.tool}`:`Using tool`;case`tool_end`:return`Running…`;default:return`Running…`}}function ts(){let e=Object.entries(ue.value);return e.length===0?null:u`
        <div class="sa-bar" role="group" aria-label="Subagents">
            <span class="sa-bar-label">Subagents</span>
            ${e.map(([e,t])=>{let n=t.status===`running`,r=t.displayName||e,i=es(t),a=()=>{t.sessionId&&fe(t.sessionId)},o=e=>{ba(e)&&a()},s=e=>{ya(e)&&(e.preventDefault(),a())},c=t.task?`${r}: ${t.task} — open subagent session`:`${r} — open subagent session`,l=Ee(t.sessionId),d=e=>t=>{if(t.stopPropagation(),t.key===`Escape`){t.preventDefault(),N();return}(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),e(t))},f=e=>{e.stopPropagation(),he(t.sessionId)},p=e=>{e.stopPropagation(),De(t.sessionId)},m=e=>{e.stopPropagation(),N()};return u`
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
                        ${ge(t)&&(l?u`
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
    `}var ns=[{id:`workspace`,label:`Workspace`,title:`Workspace files for this agent`,Icon:Jt},{id:`timeline`,label:`Timeline`,title:`Everything this agent has done, across sessions`,Icon:on},{id:`runs`,label:`Runs`,title:`Runs by this agent`,Icon:an},{id:`audit`,label:`Audit`,title:`Tool decisions recorded for this session`,Icon:sn}];function rs(e,t,n,r){if(r>0)return{lamp:`hold`,text:r===1?`Waiting for your decision`:`Waiting for ${r} decisions`};let i=Ie(e,t);return i?{lamp:`busy`,text:i}:n?{lamp:`busy`,text:`Running…`}:{lamp:`idle`,text:`Idle`}}function is(){let e=Be.value,{phase:t,detail:n}=Te.value,r=!!z.value,a=D.value.filter(e=>e.type===`approval`).length,o=i(!1);if(!e)return null;let s=rs(t,n,r,a),c=Y.value,l=T.value,d=l&&l.agent_id===e.id&&(l.session_type===`chat`||l.session_type===`telegram`);return u`
        <div class="session-head">
            <div class="session-head-id">
                <span class="lamp lamp--${s.lamp}" aria-hidden="true"></span>
                <h2 class="session-head-agent">${e.name}</h2>
                ${d&&u`
                    <span class="session-head-session" title=${`Session `+l.id}>${Vn(l)}</span>
                `}
                <span class="agent-status-label session-head-status session-head-status--${s.lamp}">${s.text}</span>
            </div>
            <div class="view-switch" role="group" aria-label="Inspect">
                ${ns.map(({id:e,label:t,title:n,Icon:r})=>u`
                    <button class="view-btn ${c===e?`active`:``}" type="button" key=${e}
                            title=${n}
                            aria-label=${t}
                            aria-pressed=${c===e}
                            data-opens-view=${e}
                            onClick=${()=>Zn(e)}>
                        <${r} />
                        <span class="view-btn-label">${t}</span>
                    </button>
                `)}
                <button class="view-btn" type="button"
                        title="Model, posture and other settings for this agent"
                        aria-label="Agent settings"
                        onClick=${()=>{o.value=!0}}>
                    <${cn} />
                    <span class="view-btn-label">Agent settings</span>
                </button>
            </div>

            ${o.value&&u`
                <${ja}
                    agent=${e}
                    onClose=${()=>{o.value=!1}} />
            `}
        </div>
    `}function as(e){let t=document.getElementById(Ai(e));if(!t)return;let n=typeof window.matchMedia==`function`&&window.matchMedia(`(prefers-reduced-motion: reduce)`).matches;t.scrollIntoView({block:`center`,behavior:n?`auto`:`smooth`}),t.focus({preventScroll:!0})}function os(){let e=D.value.filter(e=>e.type===`approval`);if(e.length===0)return null;let t=e[0],n=[...new Set(e.map(e=>e.tool).filter(Boolean))];return u`
        <div class="decision-strip" role="status">
            <span class="lamp lamp--hold" aria-hidden="true"></span>
            <span class="decision-strip-text">
                ${e.length===1?`This run is waiting for your decision on `:`This run is waiting for ${e.length} decisions: `}
                ${n.map((e,t)=>u`${t>0?`, `:``}<code>${e}</code>`)}
            </span>
            <button class="btn btn-quiet decision-strip-btn" type="button"
                    onClick=${()=>as(t.approvalId)}>
                Review
            </button>
        </div>
    `}var ss=a(!1),cs=new Set;function ls(e,t,n){return e.fromAgent?e.fromAgent===t[0]?`left`:`right`:e.type===`agent`||e.role===`assistant`?n?n===t[0]?`left`:`right`:`left`:e.type===`user`||e.role===`user`?n?n===t[0]?`right`:`left`:`right`:`center`}function us({msg:e,participants:t,perspectiveAgent:n}){let i=ls(e,t,n),a=e.fromAgent||(i===`left`?t[0]:t[1])||`?`,o=l(e.text||``),c=e.type===`agent`||e.role===`assistant`,d=s(null);return r(()=>{c&&Dr(d.current)},[o,c]),u`
        <div class="dm-msg dm-msg-${i}">
            <div class="dm-msg-name-row dm-msg-name-row-${i}">
                <div class="dm-msg-name">${a}</div>
                <${Or} ts=${e.ts} />
            </div>
            <div class="dm-msg-bubble markdown-body" ref=${d}
                 dangerouslySetInnerHTML=${{__html:o}} />
        </div>
    `}function ds({text:e}){return u`
        <div class="dm-ended-banner">
            <span class="dm-ended-label">${e}</span>
        </div>
    `}function fs(e,t){if(!e)return!1;let n=e.trim();if(!n)return!1;for(let e of t||[]){if(e.tool!==`send_message`)continue;let t=e.params&&typeof e.params.message==`string`?e.params.message.trim():``;if(t&&t===n)return!0}return!1}function ps({runId:e,agentName:n,thinkingText:r,tools:i,status:a,isLive:o}){let[s,c]=t(!1),l=o&&ke.value.get(e)||``,d=r||l,f=fs(d,i)?``:d,p=(i||[]).filter(e=>!(e.tool===`send_message`&&e.status===`done`)),m=p.length,h=(i||[]).length>0;return!o&&!h&&(!f||!f.trim())?null:u`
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
                        <${Si} key=${e.id} ...${e} />
                    `)}
                </div>
            `}
        </div>
    `}async function ms(){let e=x.value;if(!(!e||ss.value)){ss.value=!0;try{await _e(e)}catch(e){console.error(`[cancel-dm] failed:`,e)}finally{ss.value=!1}}}function hs(){let e=s(null),t=C.value;r(()=>{let t=0,r=n(()=>{D.value,cancelAnimationFrame(t),t=requestAnimationFrame(()=>{fr(e.current)})});return()=>{cancelAnimationFrame(t),r()}},[]);let i=D.value,a=Be.value?Be.value.name:null,o=t.length>=2?`${t[0]} and ${t[1]}`:`DM conversation`,c=!!z.value,l=!!xe.value,d=c||l,f=ss.value;return u`
        <div class="context-bar dm-view-header">
            <span class="dm-view-header-icon"><${dn} /></span>
            <span class="dm-view-header-label">${o}</span>
            <span class="tag dm-view-header-badge">Read-only</span>
        </div>
        <div class="dm-thread" ref=${e}>
            ${i.length===0&&u`
                <div class="empty-state">No messages in this conversation yet.</div>
            `}
            ${i.map(e=>{if(e.type===`dm_ended`){let t=`Conversation ended: ${e.reason||`ended`}`;return u`<${ds} key=${e.id} text=${t} />`}if(e.type===`system`)return u`<${ds} key=${e.id} text=${e.text} />`;if(e.type===`notification`){let t=e.metadata||{};if(t.type===`dm_ended_notification`){let n=je[t.reason]||t.reason||`ended`,r=t.detail?`DM with ${t.peer||`unknown`} ended: ${n} (${t.detail})`:`DM with ${t.peer||`unknown`} ended: ${n}`;return u`<${ds} key=${e.id} text=${r} />`}return u`<${ds} key=${e.id} text=${e.text} />`}if(e.type===`error`)return u`<div key=${e.id} class="dm-msg dm-msg-center"><div class="dm-msg-error">${e.text}</div></div>`;if(e.type===`tokens`)return null;if(e.type===`thinking`){let t=`Thinking…`;if(e.pending)t=`Sending…`;else if(e.queuedBehind>0)t=`Queued, position ${e.queuedBehind}\u2026`;else if(e.source){let n=e.source.startsWith(`peer:`)?e.source.slice(5):e.source;n&&(t=`${n} is thinking\u2026`)}return u`<div key=${e.id} class="dm-msg dm-msg-center"><div class="dm-msg-thinking">${t}</div></div>`}if(e.type===`warning`)return u`<${ds} key=${e.id} text=${e.text||`Warning`} />`;if(e.type===`run_boundary`){if(!e.status||e.status===`completed`)return null;let t=e.status===`failed`?`run failed`:e.status===`cancelled`?`run cancelled`:`run ${e.status}`;return u`<${ds} key=${e.id} text=${t} />`}if(e.type===`subagent_completed`){let t=`Subagent '${e.name||`subagent`}' ${e.status===`fail`?`failed`:`completed`}`;return u`<${ds} key=${e.id} text=${t} />`}if(e.type===`job_completed`)return u`<${ds} key=${e.id} text=${`Job '${e.jobName||`job`}' ${e.status||`completed`}`} />`;if(e.type===`context_debug`)return u`<${Oi} key=${e.id} ...${e} />`;if(e.type===`dm_reasoning`)return u`<${ps} key=${e.id} ...${e} />`;if(e.type===`tool`){if(e.tool===`send_message`&&e.status===`done`&&!e.error)return null;cs.has(e.id)||(cs.add(e.id),console.warn(`[DmConversationView] ungrouped DM tool rendered as a standalone sibling row — this fallback is meant to be dead post-#1076/#1154. Tool:`,e.tool,`id:`,e.id,`runId:`,e.runId));let n=ls({type:`agent`,role:`assistant`},t,a),r=n===`left`?t[0]:t[1];return u`
                        <div key=${e.id} class="dm-msg dm-msg-${n} dm-msg-tool-row">
                            <div class="dm-msg-name">${r||`?`}</div>
                            <${Si} ...${e} />
                        </div>
                    `}if(e.type===`image`){let n=ls(e,t,a),r=e.fromAgent||(n===`left`?t[0]:t[1])||`?`;return u`
                        <div key=${e.id} class="dm-msg dm-msg-${n}">
                            <div class="dm-msg-name-row dm-msg-name-row-${n}">
                                <div class="dm-msg-name">${r}</div>
                                <${Or} ts=${e.ts} />
                            </div>
                            <div class="dm-msg-bubble">
                                ${e.url?u`<img src=${e.url} alt=${e.alt||``} class="dm-msg-image" />`:`[Image${e.alt?`: `+e.alt:``}]`}
                            </div>
                        </div>
                    `}return e.type===`user`||e.type===`agent`?u`<${us} key=${e.id} msg=${e} participants=${t} perspectiveAgent=${a} />`:null})}
        </div>
        <div class="dm-view-footer">
            ${d?u`
                    <button class="btn btn-quiet btn-danger dm-cancel-btn" type="button"
                            disabled=${f}
                            title="Stop this DM conversation"
                            aria-label="Stop conversation"
                            onClick=${ms}>
                        <${Qt} />
                        ${f?`Stopping…`:`Stop conversation`}
                    </button>
                `:u`
                    <span class="dm-view-footer-text">Two agents are talking to each other here. You can read it, not reply in it.</span>
                `}
        </div>
    `}function gs(e){let t=new Set(e.filter(e=>e.type===`approval`).map(e=>e.runId));return t.size===0?e:e.filter(e=>!(e.type===`thinking`&&!e.pending&&!(e.queuedBehind>0)&&(!e.runId||t.has(e.runId))))}function _s(){if(!F.value)return null;let e=we.value;return u`
        <div class="stream-dead-banner">
            <span class="lamp lamp--hold stream-dead-banner-icon" aria-hidden="true"></span>
            <div class="stream-dead-banner-text" role="alert" aria-live="polite">
                ${e?`Live updates stopped. What you see may be out of date.`:`Live updates lost. Reconnecting… What you see may be out of date.`}
            </div>
            <button
                type="button"
                class="stream-dead-banner-action"
                onClick=${Oe}
                title=${e?`Reconnect live updates`:`Try to reconnect now`}
            >${e?`Reconnect`:`Retry now`}</button>
        </div>
    `}n(()=>{let e=Be.value;document.title=e?`ALMS - ${e.name}`:`ALMS`});function vs(e){let t=[],n=0;for(;n<e.length;)if(e[n].type===`tool`){let r=[];for(;n<e.length&&e[n].type===`tool`;)r.push(e[n]),n++;r.length>1?t.push({_isToolGroup:!0,key:`tg-`+r[0].id,tools:r}):t.push(r[0])}else t.push(e[n]),n++;return t}function ys(e,t,n){return t?{Icon:un,label:e?.agent_name?e.agent_name+` notifications`:`Notification session`}:e?.session_type===`job`?{Icon:Yt,label:n?n+` job session`:`Job session`}:e?.session_type===`subagent`?{Icon:fn,label:`Subagent session`}:{Icon:$t,label:`Internal session`}}function bs({messagesRef:e,internalActive:t}){let n=vs(gs(D.value));return u`
        <div id="messages" class="transcript" role="log" aria-live="polite" ref=${e}>
            ${D.value.length===0&&u`
                <div class="empty-state">
                    ${t?`Nothing has happened in this session yet.`:`Nothing here yet. Tell the agent what to do, below.`}
                </div>
            `}
            ${n.map(e=>{if(e._isToolGroup)return u`
                        <${Ci} key=${e.key} count=${e.tools.length}>
                            ${e.tools.map(e=>u`<${Si} key=${e.id} ...${e} />`)}
                        <//>
                    `;let t=e;if(t.type===`user`||t.type===`agent`)return u`<${Mr} key=${t.id} type=${t.type} text=${t.text} sealed=${t.sealed} fromAgent=${t.fromAgent} reasoning=${t.reasoning} ts=${t.ts} />`;if(t.type===`tool`)return u`<${Si} key=${t.id} ...${t} />`;if(t.type===`context_debug`)return u`<${Oi} key=${t.id} ...${t} />`;if(t.type===`approval`)return u`<${ji} key=${t.id} ...${t} />`;if(t.type===`job_completed`)return u`<${zi} key=${t.id} jobName=${t.jobName} status=${t.status} summary=${t.summary} ts=${t.ts} runId=${t.runId} truncated=${t.truncated} jobSessionUuid=${t.jobSessionUuid} jobSessionId=${t.jobSessionId} />`;if(t.type===`subagent_completed`)return u`<${Ui} key=${t.id}
                        name=${t.name} task=${t.task} status=${t.status}
                        toolCount=${t.toolCount} durationMs=${t.durationMs}
                        sessionId=${t.sessionId} summary=${t.summary} />`;if(t.type===`image`)return u`<${Nr} key=${t.id}
                        role=${t.role} fromAgent=${t.fromAgent} ts=${t.ts}
                        url=${t.url} alt=${t.alt} />`;if(t.type===`error`)return u`<${Ir} key=${t.id} text=${t.text} code=${t.code} />`;if(t.type===`warning`)return u`<${Lr} key=${t.id} id=${t.id} text=${t.text} code=${t.code} />`;if(t.type===`run_boundary`)return u`<${zr} key=${t.id} status=${t.status} error=${t.error} />`;if(t.type===`system`)return u`<${Rr} key=${t.id} text=${t.text} />`;if(t.type===`dm_ended`)return u`<${Br} key=${t.id} peer=${t.peer} reason=${t.reason} detail=${t.detail} />`;if(t.type===`notification`){let e=t.metadata||{};return e.type===`dm_ended_notification`?u`<${Br} key=${t.id} peer=${e.peer||`unknown`} reason=${je[e.reason]||e.reason||`conversation ended`} detail=${e.detail} />`:u`<${Rr} key=${t.id} text=${t.text} />`}return t.type===`tokens`?u`<${Fr} key=${t.id} usage=${t.usage} />`:t.type===`thinking`?u`<${Pr} key=${t.id}
                        pending=${t.pending} queuedBehind=${t.queuedBehind} source=${t.source} />`:null})}
        </div>
    `}function xs(){let e=x.value;return u`
        <div class="context-bar sa-breadcrumb">
            <button class="btn btn-quiet sa-breadcrumb-btn" type="button" onClick=${()=>be()}>
                <${ln} />
                Back to parent session
            </button>
            ${z.value&&(Ee(e)?u`
                    <span class="sa-cancel-confirm-group sa-breadcrumb-cancel" role="group"
                          aria-label="Confirm cancel subagent"
                          onKeyDown=${e=>{e.key===`Escape`&&(e.preventDefault(),N())}}>
                        <span class="sa-cancel-confirm-label">Cancel this subagent?</span>
                        <button class="sa-confirm-btn sa-confirm-yes" type="button"
                                title="Yes, cancel this subagent"
                                onClick=${()=>De(e)}>Yes</button>
                        <button class="sa-confirm-btn sa-confirm-no" type="button"
                                title="No, keep it running"
                                onClick=${()=>N()}>No</button>
                    </span>
                `:u`
                    <button class="btn btn-quiet btn-danger sa-breadcrumb-cancel-btn sa-breadcrumb-cancel" type="button"
                            title="Cancel this subagent"
                            onClick=${()=>he(e)}>
                        Cancel subagent
                    </button>
                `)}
        </div>
    `}function Ss(){let e=s(null);r(()=>{let t=0,r=n(()=>{D.value,cancelAnimationFrame(t),t=requestAnimationFrame(()=>{fr(e.current)})});return()=>{cancelAnimationFrame(t),r()}},[]);let t=Ye.value||Qe.value,i=y.value,a=f.value,o=j.value,c=T.value,l=ys(c,o,ce.value),d=c?.session_type?`internal-session-`+c.session_type:``;return u`
        <main id="chat">
            <${is} />
            <${qo} sessionId=${x.value} onOpenSettings=${Wt} />
            ${t&&u`
                <div id="messages" class="transcript" role="log" aria-live="polite">
                    <div class="loading-state">
                        ${Ye.value?`Loading agent…`:`Loading session…`}
                    </div>
                </div>
            `}
            ${!t&&i&&u`<${hs} />`}
            ${!t&&!i&&u`
                ${a&&u`
                    <div class="context-bar internal-session-header ${d}">
                        <span class="internal-session-header-icon"><${l.Icon} /></span>
                        <span class="internal-session-header-label">${l.label}</span>
                        <span class="tag internal-session-header-badge">Read-only</span>
                    </div>
                `}
                ${de.value&&u`<${xs} />`}
                <${bs} messagesRef=${e} internalActive=${a} />
                <${Gi} />
                <${ts} />
                <${os} />
                ${a?u`
                        <div class="internal-session-footer">
                            <span class="internal-session-footer-text">
                                Agents write this session. You can read it, not reply in it.
                            </span>
                        </div>
                    `:u`<${Zi} />`}
            `}
        </main>
    `}function Cs(){return u`
        <header class="setup-bar">
            <h1 class="wordmark">ALMS</h1>
            <span class="lamp lamp--${rr(K.value,F.value)}" aria-hidden="true"></span>
            <!-- Not a live region while the stream-dead banner is up: the
                 banner announces it, once. See Sidebar. -->
            <span id="status" role=${F.value?void 0:`status`}>${ir(K.value,F.value,we.value)}</span>
            ${Xe.value&&u`
                <button class="retry-btn" type="button" onClick=${Ze}>Retry</button>
            `}
            <span class="setup-bar-spacer"></span>
            <button class="icon-btn" type="button"
                    aria-label=${Z.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                    title=${Z.value===`dark`?`Switch to light theme`:`Switch to dark theme`}
                    onClick=${er}>
                ${Z.value===`dark`?u`<${nn} />`:u`<${rn} />`}
            </button>
            <button class="btn btn-quiet settings-btn" type="button" onClick=${Wt}>
                <${$t} />
                Settings
            </button>
        </header>
    `}function ws(){return u`
        <${_s} />
        ${R.value.length>0?u`
                <${cr} />
                <div id="main">
                    <${sr} />
                    <${Ss} />
                    <${Ro} />
                </div>`:u`
                <${Cs} />
                <${$o} />`}
        <${Ko} open=${Ut.value} onClose=${Gt} />
    `}c(u`<${ws} />`,document.getElementById(`app`));function Ts(){Xe.value=!1,K.value=`connecting...`,It().then(()=>{K.value=`connected`}).catch(()=>{K.value=`offline`,Xe.value=!0})}$e(Ts),Ae(),Ts();export{Lt as a,It as i,qi as n,Nt as o,Ki as r,zt as s,Zi as t};