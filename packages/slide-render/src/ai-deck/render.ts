import { parse, type HTMLElement, type Node } from "node-html-parser";
import type { AiSlideDeckDocumentV1 } from "@soanday/domain";
import { katexStyleTag, renderMathToHtml } from "../katex-assets.js";
import { sanitizeAiSlideHtml, sanitizeThemeCss } from "./sanitize.js";

/**
 * Assembles a stored AI Slide Canvas document into one self-contained HTML
 * page: theme CSS, one `<section class="slide">` per slide (the class the
 * existing view/export/measure bridges in `apps/web/lib/derivatives/
 * derivative-render.ts` look for), KaTeX rendered inside text boxes,
 * illustrations inlined as data URIs, and a small runtime for navigation.
 *
 * Images are data URIs on purpose: the page runs in an opaque-origin
 * sandbox, so it cannot send the teacher's cookies to fetch a private
 * Storage object, and the CSP only allows `img-src data: blob:`.
 */

const DEFAULT_MIN_FONT_PX = 20;

const BASE_CSS = `html,body{margin:0;height:100%;background:#0b1020;overflow:hidden}
.deck-stage{position:absolute;left:50%;top:50%;width:1280px;height:720px;transform:translate(-50%,-50%) scale(var(--deck-scale,1));transform-origin:center center}
.deck-stage>.slide{position:absolute!important;left:0!important;top:0!important;width:1280px!important;height:720px!important;overflow:hidden!important;box-sizing:border-box;margin:0!important}
.deck-stage>.slide:not(.active){display:none!important}
img[data-img]{mix-blend-mode:multiply;object-fit:contain}
.deck-math-error{color:#b91c1c}
.deck-editing .deck-stage [data-slot]{cursor:text;border-radius:4px}
.deck-editing .deck-stage [data-slot]:hover{outline:2px dashed rgba(61,108,240,.6);outline-offset:4px}
.deck-editing .deck-stage [data-slot]:focus{outline:2px solid #3d6cf0;outline-offset:4px;background:rgba(61,108,240,.07)}`;

const RUNTIME = `(function(){var slides=[].slice.call(document.querySelectorAll('.deck-stage>.slide'));var cur=0;
function post(m){try{parent.postMessage(m,'*')}catch(_){}}
function fit(){var s=Math.min(window.innerWidth/1280,window.innerHeight/720);if(!(s>0))s=1;document.documentElement.style.setProperty('--deck-scale',String(s))}
function show(i){if(!slides.length)return;i=Math.max(0,Math.min(slides.length-1,i));for(var k=0;k<slides.length;k++){if(k===i)slides[k].classList.add('active');else slides[k].classList.remove('active')}cur=i;post({type:'deck-slide-changed',index:i,total:slides.length})}
document.addEventListener('keydown',function(e){var t=e.target;if(t&&(t.isContentEditable||(t.closest&&t.closest('[contenteditable="true"]')))){if(e.key==='Escape'&&t.blur)t.blur();return}var k=e.key;if(k==='ArrowRight'||k==='PageDown'||k===' '||k==='Enter'){if(e.preventDefault)e.preventDefault();show(cur+1)}else if(k==='ArrowLeft'||k==='PageUp'||k==='Backspace'){show(cur-1)}else if(k==='Home'){show(0)}else if(k==='End'){show(slides.length-1)}});
window.addEventListener('message',function(e){var d=e&&e.data;if(d&&d.type==='deck-goto'&&typeof d.index==='number')show(d.index)});
window.addEventListener('resize',fit);fit();
function overflow(){var bad=[];for(var k=0;k<slides.length;k++){var el=slides[k];var was=el.classList.contains('active');el.classList.add('active');if(el.scrollHeight>el.clientHeight+2||el.scrollWidth>el.clientWidth+2)bad.push(k);if(!was)el.classList.remove('active')}post({type:'deck-slide-overflow',indexes:bad})}
var start=0;try{var q=new URLSearchParams(location.search).get('slide');if(q)start=parseInt(q,10)||0}catch(_){}
show(start);var ready=(document.fonts&&document.fonts.ready)?document.fonts.ready:Promise.resolve();ready.then(function(){try{if(window.__deckFit)window.__deckFit()}catch(_){}setTimeout(overflow,60)});})();`;


/**
 * In-slide editing bridge (the deck runs in an opaque-origin sandbox, so the
 * studio can only talk to it by postMessage). Commands are accepted only from
 * the embedding page (`e.source === parent`):
 * - `deck-edit-mode {on}`: text boxes (`[data-slot]`) become contenteditable,
 *   with hover/focus outlines.
 * - `deck-set-slot-text {slideId, slot, text}`: mirror an edit made in the
 *   side panel; set as plain text (innerText), never as HTML.
 * Every keystroke posts `deck-slot-edited {slideId, slot, text}` with the
 * slot's PLAIN source text — rendered KaTeX is turned back into `\(latex\)`,
 * and a box holding a formula switches to its LaTeX source when focused so
 * the teacher edits the formula, not KaTeX's glyph soup.
 */
const EDIT_BRIDGE = String.raw`(function(){var editing=false;
function post(m){try{parent.postMessage(m,'*')}catch(_){}}
function slotOf(node){while(node&&node.nodeType!==1)node=node.parentNode;return node&&node.closest?node.closest('.deck-stage [data-slot]'):null}
function source(el){var out='';function walk(n){if(n.nodeType===3){out+=n.nodeValue;return}if(n.nodeType!==1)return;if(n.classList&&n.classList.contains('deck-math')){out+='\\('+(n.getAttribute('data-latex')||'')+'\\)';return}var tag=n.tagName;if(tag==='BR'){out+='\n';return}var block=tag==='DIV'||tag==='P'||tag==='LI';if(block&&out&&out.charAt(out.length-1)!=='\n')out+='\n';for(var i=0;i<n.childNodes.length;i++)walk(n.childNodes[i])}for(var j=0;j<el.childNodes.length;j++)walk(el.childNodes[j]);return out.replace(/ /g,' ').replace(/\n+$/,'')}
function setText(el,text){var nav=el.ownerDocument.defaultView&&el.ownerDocument.defaultView.navigator;if(typeof el.innerText==='string'&&!(nav&&/jsdom/i.test(nav.userAgent||''))){el.innerText=text}else{el.textContent=text}}
function setEditing(on){editing=!!on;var root=document.documentElement;if(editing)root.classList.add('deck-editing');else root.classList.remove('deck-editing');var slots=document.querySelectorAll('.deck-stage [data-slot]');for(var i=0;i<slots.length;i++){if(editing){slots[i].setAttribute('contenteditable','true');slots[i].setAttribute('spellcheck','false')}else{slots[i].removeAttribute('contenteditable');slots[i].removeAttribute('spellcheck')}}if(!editing&&document.activeElement&&document.activeElement.blur)document.activeElement.blur()}
document.addEventListener('focusin',function(e){if(!editing)return;var el=slotOf(e.target);if(el&&el.querySelector('.deck-math')){setText(el,source(el))}});
document.addEventListener('input',function(e){var el=slotOf(e.target);if(!el)return;var slide=el.closest('[data-slide-id]');if(!slide)return;post({type:'deck-slot-edited',slideId:slide.getAttribute('data-slide-id'),slot:el.getAttribute('data-slot'),text:source(el)})});
document.addEventListener('paste',function(e){if(!slotOf(e.target))return;var t=e.clipboardData&&e.clipboardData.getData('text/plain');if(typeof t!=='string')return;e.preventDefault();if(document.execCommand)document.execCommand('insertText',false,t)});
window.addEventListener('message',function(e){if(e.source!==parent)return;var d=e.data;if(!d||typeof d.type!=='string')return;if(d.type==='deck-edit-mode'){setEditing(d.on)}else if(d.type==='deck-set-slot-text'&&typeof d.slideId==='string'&&typeof d.slot==='string'&&typeof d.text==='string'){var slides=document.querySelectorAll('.deck-stage>.slide');for(var i=0;i<slides.length;i++){if(slides[i].getAttribute('data-slide-id')!==d.slideId)continue;var slots=slides[i].querySelectorAll('[data-slot]');for(var k=0;k<slots.length;k++){if(slots[k].getAttribute('data-slot')===d.slot&&document.activeElement!==slots[k])setText(slots[k],d.text)}}}})})();`;


/**
 * Fitting pass, run on load and again once web fonts are ready (metrics
 * change). The model is told body text ≥ 26px but does not always comply,
 * and sometimes lays out a row wider than the slide. Per slide (each is made
 * active while measured, since inactive slides are display:none):
 * 1. Font floor: any element with its own text below `data-min-font` (grade
 *    based) is raised to it; short labels (≤ 24 chars) only to 16px so pills
 *    and kickers keep their design.
 * 2. Horizontal: the outermost element whose own row of children runs past
 *    the slide's right edge is zoomed down as a whole (min 0.5) — e.g. an
 *    11-tick number line shrinks evenly instead of squashing its last label.
 *    Absolutely positioned decorations are ignored here and in the fit test,
 *    since they bleed past the edges on purpose.
 * 3. If the raised text makes the slide overflow vertically, the floor is
 *    lowered 2px at a time until it fits, down to the model's own sizes.
 * Everything is recorded and restored before each pass, so it is idempotent.
 */
const FIT = String.raw`(function(){var stage=document.querySelector('.deck-stage');if(!stage)return;
var MIN=parseFloat(stage.getAttribute('data-min-font'))||20,SHORT=24,SHORT_MIN=16;
function skip(el){return !!(el.closest&&el.closest('.deck-math,svg'))}
function ownText(el){for(var i=0;i<el.childNodes.length;i++){var c=el.childNodes[i];if(c.nodeType===3&&c.nodeValue&&c.nodeValue.trim())return true}return false}
function remember(el){if(el.__fit)return;el.__fit={fs:el.style.fontSize,lh:el.style.lineHeight,zoom:el.style.zoom}}
function reset(all){for(var i=0;i<all.length;i++){var el=all[i];if(!el.__fit)continue;el.style.fontSize=el.__fit.fs;el.style.lineHeight=el.__fit.lh;el.style.zoom=el.__fit.zoom}}
function floor(all,px){if(!px)return;for(var i=0;i<all.length;i++){var el=all[i];if(skip(el)||!ownText(el))continue;var cs=getComputedStyle(el);var size=parseFloat(cs.fontSize);var len=(el.textContent||'').trim().length;var target=len<=SHORT?Math.min(px,SHORT_MIN):px;if(size+0.5<target){remember(el);el.style.fontSize=target+'px';var lh=parseFloat(cs.lineHeight);if(lh&&lh<target*1.2)el.style.lineHeight='1.3'}}}
function leftIn(el,slide){var x=0,n=el;while(n&&n!==slide){x+=n.offsetLeft;n=n.offsetParent}return n===slide?x:null}
function markFlow(slide,all){for(var i=0;i<all.length;i++){var el=all[i];var p=el.parentElement;var pos=getComputedStyle(el).position;el.__out=pos==='absolute'||pos==='fixed'||!!(p&&p!==slide&&p.__out)}}
function childOverflows(el){for(var i=0;i<el.children.length;i++){var c=el.children[i];if(c.__out)continue;if(getComputedStyle(c).overflowX==='visible'&&c.scrollWidth>c.clientWidth+2)return true}return false}
function within(list,el){for(var i=0;i<list.length;i++)if(list[i].contains(el))return true;return false}
function wide(slide,all){var W=slide.clientWidth;var done=[];for(var pass=0;pass<3;pass++){var changed=false;for(var i=0;i<all.length;i++){var el=all[i];if(el.__out||skip(el)||within(done,el))continue;var left=leftIn(el,slide);if(left===null||el.offsetWidth===0)continue;var cs=getComputedStyle(el);var z=parseFloat(el.style.zoom)||1;var ratio=1;if(cs.overflowX==='visible'&&el.scrollWidth>el.clientWidth+2&&left+el.scrollWidth>W+1&&!childOverflows(el)){ratio=el.clientWidth/el.scrollWidth}else if(left+el.offsetWidth>W+1&&left<W){ratio=(W-left)/el.offsetWidth}if(ratio<0.995){remember(el);el.style.zoom=String(Math.max(0.5,z*ratio));done.push(el);changed=true}}if(!changed)break}}
function fits(slide,all){var box=slide.getBoundingClientRect();var scale=box.height/(slide.offsetHeight||1)||1;var limit=slide.clientHeight+2;for(var i=0;i<all.length;i++){var el=all[i];if(el.__out||skip(el))continue;var r=el.getBoundingClientRect();if(!r.height)continue;if((r.bottom-box.top)/scale>limit)return false}return true}
function fitSlide(slide){var was=slide.classList.contains('active');slide.classList.add('active');var all=slide.querySelectorAll('*');reset(all);markFlow(slide,all);
for(var px=MIN;px>=12;px-=2){reset(all);floor(all,px);wide(slide,all);if(fits(slide,all))break;if(px-2<12){reset(all);wide(slide,all)}}
if(!was)slide.classList.remove('active')}
function fitAll(){var slides=stage.querySelectorAll(':scope>.slide');for(var i=0;i<slides.length;i++){try{fitSlide(slides[i])}catch(_){}}}
window.__deckFit=fitAll;fitAll();})();`;

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function textNodesOf(el: HTMLElement): Node[] {
  const out: Node[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === 3) out.push(node);
    else if (node.nodeType === 1) for (const child of node.childNodes) walk(child);
  };
  for (const child of el.childNodes) walk(child);
  return out;
}

/** Renders `\(...\)` inside every text box; returns how many formulas became KaTeX markup. */
function renderSlotMath(root: HTMLElement): number {
  let rendered = 0;
  for (const slot of root.querySelectorAll("[data-slot]")) {
    for (const node of textNodesOf(slot)) {
      // The model is told to write only \\(…\\), but display math \\[…\\] still
      // shows up; render it inline in display style rather than leak raw LaTeX.
      const text = node.text.replace(/\\\[([\s\S]*?)\\\]/gu, (_match, latex: string) => `\\(\\displaystyle ${latex.trim()}\\)`);
      if (!text.includes("\\(")) continue;
      const result = renderMathToHtml(text);
      rendered += result.rendered;
      node.parentNode.exchangeChild(node, parse(result.html));
    }
  }
  return rendered;
}

/**
 * `nonce`: when given, the runtime `<script>` carries it so the render
 * route's CSP can use `script-src 'nonce-…'` instead of `'unsafe-inline'` —
 * then no script that slipped into model-written markup can run.
 */
export function renderAiDeckHtml(doc: AiSlideDeckDocumentV1, opts: { images: Record<string, string>; nonce?: string }): string {
  let formulas = 0;
  const sections = doc.slides.map((slide, index) => {
    // Defence in depth: re-run the (idempotent) sanitizer on stored markup, so
    // a document written before a sanitizer fix is still served inert.
    const root = parse(sanitizeAiSlideHtml(slide.html));
    formulas += renderSlotMath(root);
    const src = opts.images[slide.id];
    for (const img of root.querySelectorAll("img[data-img]")) {
      if (src && src.startsWith("data:image/")) img.setAttribute("src", src);
      else img.remove();
    }
    const notes = slide.notes.trim();
    const notesAttr = notes ? ` data-speaker-notes="${Buffer.from(JSON.stringify([notes]), "utf8").toString("base64")}"` : "";
    const active = index === 0 ? " active" : "";
    return `<section class="slide${active}" data-slide-id="${escapeHtml(slide.id)}"${notesAttr}>${root.toString()}</section>`;
  });
  const theme = sanitizeThemeCss(doc.themeCss);
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(doc.title)}</title>
<style data-ai-deck-theme>${theme}</style>
<style data-ai-deck-base>${BASE_CSS}</style>
${formulas > 0 ? katexStyleTag() : ""}
</head><body><div class="deck-stage" data-min-font="${doc.minFontPx ?? DEFAULT_MIN_FONT_PX}">
${sections.join("\n")}
</div><script${opts.nonce ? ` nonce="${escapeHtml(opts.nonce)}"` : ""} data-ai-deck-runtime>${FIT}${RUNTIME}${EDIT_BRIDGE}</script></body></html>`;
}
