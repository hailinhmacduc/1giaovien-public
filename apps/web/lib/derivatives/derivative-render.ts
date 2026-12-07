import { htmlToImageUmdSource } from "./vendor/html-to-image.vendor.js";

/**
 * Injected into the served deck HTML so the presentation player can drive the
 * deck's own ←/→ keyboard nav from the parent. The deck iframe is sandboxed with
 * an opaque origin, so programmatic focus never routes real key events into it;
 * instead the parent posts `{type:'deck-key', key}` and this bridge re-dispatches
 * a synthetic keydown that the deck's existing `document` keydown handler picks up.
 * postMessage is cross-origin-permitted, so this needs no `allow-same-origin`.
 */
const NAV_BRIDGE = `<script data-deck-nav-bridge>(function(){window.addEventListener('message',function(e){var d=e&&e.data;if(!d||d.type!=='deck-key'||typeof d.key!=='string')return;var ev;try{ev=new KeyboardEvent('keydown',{key:d.key,bubbles:true,cancelable:true})}catch(_){ev=document.createEvent('Event');ev.initEvent('keydown',true,true);try{ev.key=d.key}catch(__){}}document.dispatchEvent(ev)});document.addEventListener('keydown',function(e){if(e.key==='Escape'){try{parent.postMessage({type:'deck-escape'},'*')}catch(_){}}})})();</script>`;

/** Adds `nonce` to every `<script` opening tag of an INJECTED snippet (never to the deck's own markup). */
function withNonce(snippet: string, nonce?: string): string {
  if (!nonce) return snippet;
  const safe = nonce.replace(/[^A-Za-z0-9+/=_-]/gu, "");
  return snippet.replace(/<script\b/gu, `<script nonce="${safe}"`);
}

function injectNavBridge(html: string, nonce?: string): string {
  const idx = html.toLowerCase().lastIndexOf("</body>");
  const bridge = withNonce(NAV_BRIDGE, nonce);
  return idx === -1 ? html + bridge : html.slice(0, idx) + bridge + html.slice(idx);
}

/**
 * Universal slide-change motion (injected in VIEW mode only — see below). Every
 * template marks the on-screen slide with `.slide.active`; when that class lands
 * on a new slide (nav, or first paint), the active slide fades + rises + gently
 * scales in and its direct children stagger up, matching the internal player's
 * feel. Uses only opacity/transform so it never disturbs layout, and the whole
 * block is gated on `prefers-reduced-motion: no-preference` (so the `both`
 * fill-mode never leaves content stuck invisible for motion-reduced users).
 *
 * NOT injected in export mode: the .pptx rasteriser forces each slide active and
 * captures within two frames, which would otherwise photograph a mid-animation,
 * half-faded slide.
 */
const TRANSITION_STYLE = `<style data-deck-transitions>@media (prefers-reduced-motion: no-preference){@keyframes deckSlideIn{from{opacity:0;transform:translateY(20px) scale(.985)}to{opacity:1;transform:none}}@keyframes deckChildIn{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}.slide.active{animation:deckSlideIn .5s cubic-bezier(.22,.61,.36,1) both}.slide.active>*{animation:deckChildIn .55s cubic-bezier(.22,.61,.36,1) both}.slide.active>*:nth-child(1){animation-delay:.05s}.slide.active>*:nth-child(2){animation-delay:.11s}.slide.active>*:nth-child(3){animation-delay:.17s}.slide.active>*:nth-child(4){animation-delay:.23s}.slide.active>*:nth-child(5){animation-delay:.29s}.slide.active>*:nth-child(6){animation-delay:.35s}.slide.active>*:nth-child(n+7){animation-delay:.4s}}</style>`;

function injectTransitions(html: string): string {
  const idx = html.toLowerCase().lastIndexOf("</body>");
  return idx === -1 ? html + TRANSITION_STYLE : html.slice(0, idx) + TRANSITION_STYLE + html.slice(idx);
}

/**
 * Autofit: for every `[data-slot]` on the currently active `.slide`, shrinks
 * font-size while it overflows (`scrollHeight > clientHeight + 1`), at 5%
 * of the element's ORIGINAL computed size per pass, for a `for`-loop-bounded
 * max of 6 passes (structural — the loop cannot run away even if the fit
 * check it also breaks early on is ever broken), each pass explicitly
 * clamped to a named `floorPx` (70% of original) via `Math.max`-equivalent
 * ternary so the floor is a real, independent guard rather than an
 * arithmetic side effect of the pass count — note that for THESE exact
 * numbers (5% * 6 passes = 30%, the complement of the 70% floor) the clamp
 * is provably a no-op at pass 6 today; it exists as defense-in-depth against
 * future constant drift, not because this test suite can observe it acting
 * alone. The applied-pass count is recorded on `data-deck-autofit-passes`
 * so tests can assert the cap independent of the resulting font size.
 * Runs once immediately (first paint) and again on every future `.slide`
 * class change (nav, or the export bridge's own active-slide loop below), so
 * the .pptx rasteriser always photographs the same shrunk text the viewer
 * sees. Idempotent: the original size is cached in `data-deck-autofit-
 * original` the first time an element is measured, so re-showing an
 * already-shrunk slide re-derives all (up to 6) passes from that cached
 * original — never from the element's current, possibly-already-shrunk
 * on-screen size — so it can't compound shrinkage across repeated re-shows.
 * Slides still overflowing at the floor are reported once via
 * `{type:'deck-overflow', requestId, slides:[...]}` so the embedding preview
 * can warn about the source lesson content — nothing is posted when nothing
 * overflows. `requestId` is read off this frame's own query string (same
 * trick as `EXPORT_READY_BRIDGE`), so a parent hosting more than one deck
 * frame — the visible preview plus the hidden export/measure frames — can
 * tell which one is talking.
 * Exported as a plain string (not wrapped in `<script>` tags) so it is
 * unit-testable with a bare `eval` in jsdom; see `injectAutofit` for how
 * it's inlined into the deck HTML.
 */
export function autofitScript(): string {
  return "(function(){function fit(){try{var slides=document.querySelectorAll('.slide');var overflowing=[];for(var i=0;i<slides.length;i++){var slide=slides[i];if(!slide.classList.contains('active'))continue;var slots=slide.querySelectorAll('[data-slot]');for(var j=0;j<slots.length;j++){var el=slots[j];try{if(!el.dataset.deckAutofitOriginal){var cs=window.getComputedStyle?window.getComputedStyle(el):null;var base=cs?parseFloat(cs.fontSize):NaN;if(!base||isNaN(base))continue;el.dataset.deckAutofitOriginal=String(base)}var original=parseFloat(el.dataset.deckAutofitOriginal);if(!original||isNaN(original))continue;var floorPx=original*0.7;var passesApplied=0;for(var pass=1;pass<=6;pass++){if(el.scrollHeight<=el.clientHeight+1)break;var candidate=original-(original*0.05*pass);var nextPx=candidate<floorPx?floorPx:candidate;el.style.fontSize=nextPx+'px';passesApplied=pass}el.dataset.deckAutofitPasses=String(passesApplied);if(el.scrollHeight>el.clientHeight+1){overflowing.push({index:i,slot:el.getAttribute('data-slot')})}}catch(_){}}}if(overflowing.length){var rq=null;try{rq=new URLSearchParams(location.search).get('requestId')}catch(_){}try{parent.postMessage({type:'deck-overflow',requestId:rq,slides:overflowing},'*')}catch(_){}}}catch(_){}}fit();try{if(window.MutationObserver){var root=document.body||document.documentElement;new MutationObserver(function(){fit()}).observe(root,{attributes:true,attributeFilter:['class'],subtree:true})}}catch(_){}})();";
}

function injectAutofit(html: string, nonce?: string): string {
  const script = withNonce(`<script data-deck-autofit>${autofitScript()}</script>`, nonce);
  const idx = html.toLowerCase().lastIndexOf("</body>");
  return idx === -1 ? html + script : html.slice(0, idx) + script + html.slice(idx);
}

/**
 * View-mode preparation for the AI Slide Canvas render route
 * (`/api/ai-slides/[id]/render`): keyboard-nav bridge + autofit + slide
 * transitions. Export mode (`prepareDeckHtmlForExport` below) gets its own
 * `injectAutofit` call, so both modes share one measure.
 */
export function prepareDeckHtmlForView(html: string, opts: { nonce?: string } = {}): string {
  return injectTransitions(injectAutofit(injectNavBridge(html, opts.nonce), opts.nonce));
}

/**
 * Export bridge (only injected in `mode:"export"`). Listens for a
 * `{type:'deck-export'}` postMessage, then rasterises every `.slide` (each
 * template marks its slide roots with the `.slide` class and toggles `.active`
 * for visibility) to a JPEG data URL using the inlined html-to-image, and posts
 * the images back to whoever asked. Export mode skips re-reading remote font
 * stylesheets because Chromium blocks that access inside the opaque sandbox.
 * Runs inside the opaque-origin sandbox — html-to-image works there (no helper
 * iframe); it replies via `event.source`/`parent`, which postMessage permits
 * across the sandbox without `allow-same-origin`.
 */
const EXPORT_BRIDGE = `<script data-deck-export-bridge>(function(){window.addEventListener('message',function(e){var d=e&&e.data;if(!d||d.type!=='deck-export')return;var reply=function(m){try{(e.source||parent).postMessage(m,'*')}catch(_){}};(async function(){try{if(document.fonts&&document.fonts.ready){try{await document.fonts.ready}catch(_){}}var slides=Array.prototype.slice.call(document.querySelectorAll('.slide'));if(!slides.length){reply({type:'deck-export-done',ok:false,error:'no-slides'});return}var quality=typeof d.quality==='number'?d.quality:0.9;var pixelRatio=typeof d.pixelRatio==='number'?d.pixelRatio:2;var fontEmbedCSS='';try{fontEmbedCSS=await htmlToImage.getFontEmbedCSS(document.body)}catch(_){}var images=[];for(var i=0;i<slides.length;i++){slides.forEach(function(s){s.classList.remove('active')});slides[i].classList.add('active');await new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(r)})});var el=slides[i];var w=el.offsetWidth,h=el.offsetHeight;var url=await htmlToImage.toJpeg(el,{quality:quality,pixelRatio:pixelRatio,width:w,height:h,backgroundColor:'#ffffff',fontEmbedCSS:fontEmbedCSS});images.push({data:url,w:w,h:h});reply({type:'deck-export-progress',done:i+1,total:slides.length})}reply({type:'deck-export-done',ok:true,images:images})}catch(err){reply({type:'deck-export-done',ok:false,error:String(err&&err.message||err)})}})()})})();</script>`;

// A child-ready handshake avoids dropping the single export request when a
// browser reports iframe load before all sandboxed inline listeners are live.
const EXPORT_READY_BRIDGE = `<script data-deck-export-ready>try{var q=new URLSearchParams(location.search);parent.postMessage({type:'deck-export-ready',requestId:q.get('requestId')},'*')}catch(_){}</script>`;

function exportBridgeScript(): string {
  // Echo the parent's unguessable request id on every progress/result message.
  // Opaque sandbox WindowProxy identity differs between browsers, so the token
  // is the stable way to reject unrelated page messages.
  return EXPORT_BRIDGE
    .replace("var reply=function(m){try{", "var reply=function(m){try{m.requestId=d.requestId;")
    // The frame already loaded its web fonts. Re-scanning cross-origin Google
    // stylesheets only emits SecurityErrors in Chromium; an explicit empty
    // fontEmbedCSS tells html-to-image to use the rendered fonts as-is.
    .replace(
      "var fontEmbedCSS='';try{fontEmbedCSS=await htmlToImage.getFontEmbedCSS(document.body)}catch(_){}",
      "var fontEmbedCSS='';",
    )
    // Off-screen iframe requestAnimationFrame can be suspended by Chromium.
    // A short timer still lets the active-class layout settle before capture.
    .replace(
      "await new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(r)})});",
      "await new Promise(function(r){setTimeout(r,16)});",
    );
}

function exportLibScript(): string {
  return `<script data-deck-export-lib>${htmlToImageUmdSource()}</script>`;
}

/**
 * Source text of a standalone `function splitRuns(value){...}` declaration —
 * behaviorally identical to the one exported from `deck-measure.ts`, but
 * duplicated as plain text (not imported) since `measureBridgeScript` below
 * runs with no module system inside the sandboxed iframe. Extracted into its
 * own function (rather than inlined directly in `measureBridgeScript`) so a
 * test can eval it standalone — wrapped in parens to turn the declaration
 * into an expression eval returns — and assert it produces the exact same
 * output as `deck-measure.ts`'s `splitRuns` on the same inputs, catching the
 * two copies drifting apart.
 */
export function deckMeasureSplitRunsScript(): string {
  return "function splitRuns(value){var runs=[];var re=/\\\\\\(([\\s\\S]*?)\\\\\\)/g;var lastIndex=0;var m;while((m=re.exec(value))){if(m.index>lastIndex)runs.push({kind:'text',value:value.slice(lastIndex,m.index)});runs.push({kind:'math',value:m[1]});lastIndex=m.index+m[0].length}if(lastIndex<value.length)runs.push({kind:'text',value:value.slice(lastIndex)});return runs}";
}

/**
 * Measurement bridge (export mode only, alongside the export bridge — both
 * need the same inlined `htmlToImage`). Listens for `{type:'deck-measure',
 * requestId}` and replies `{type:'deck-measure-done', requestId, ok, slides}`
 * with, per slide: a background JPEG (every `[data-slot]`/`.deck-math`
 * hidden via `visibility:hidden` so layout never shifts), and per
 * `[data-slot]` box its position/size as PERCENTAGES of the `.slide` box
 * (survives any viewport — the .pptx slide has its own dimensions), its
 * resolved style, and its content split into ordered text/formula runs (a
 * `.deck-math` span's run comes from its `data-latex`, the LaTeX SOURCE
 * the renderer wrote there — never from the rendered KaTeX glyphs); and the
 * slide's speaker notes, read from the `.slide` element's own optional
 * `data-speaker-notes` attribute (base64 of UTF-8 JSON — base64's alphabet
 * has no HTML-syntax characters, so it survives HTML attribute handling
 * untouched). `b64ToUtf8` (below) reverses `atob` + `TextDecoder` (plain
 * `atob` alone mangles multi-byte characters), then `JSON.parse` restores
 * the string array. No attribute, non-base64 content, or JSON that isn't an
 * array of strings all yield `[]` — wrapped in try/catch so a malformed
 * attribute can never throw and drop the slide.
 *
 * Loops every `.slide` making each `.active` in turn (like the export
 * bridge) rather than reading geometry off the DOM as-is: `autofitScript`
 * (above) only shrinks `[data-slot]` fonts on the slide that's currently
 * `.active` (its MutationObserver fires on class changes), so a slide that
 * was never made active has never been autofitted. Cycling `.active` here
 * is what makes autofit run — and settle, via the same `setTimeout` frame
 * wait the export bridge uses — before this reads `fontSizePx`, so the
 * measurement always reflects the POST-shrink size, matching what export
 * actually rasterises.
 *
 * `splitRuns` (`deckMeasureSplitRunsScript` above) is a plain-string
 * `\(...\)` splitter identical to the one exported from `deck-measure.ts` —
 * duplicated verbatim, not imported: this runs with no module system inside
 * the sandboxed iframe, same as every other bridge in this file. Exported
 * (unwrapped, like `autofitScript`) so it's unit-testable with a bare `eval`
 * in jsdom.
 */
export function measureBridgeScript(): string {
  return "(function(){" + deckMeasureSplitRunsScript()
    + "function elementRuns(el){var runs=[];var children=el.childNodes;for(var i=0;i<children.length;i++){var node=children[i];if(node.nodeType===1&&node.classList&&node.classList.contains('deck-math')){var latex=node.getAttribute('data-latex')||'';if(latex)runs.push({kind:'math',value:latex})}else if(node.nodeType===3||node.nodeType===1){runs=runs.concat(splitRuns(node.textContent||''))}}return runs.filter(function(r){return r.value!==''})}"
    + "function toHex(rgb){var m=/rgba?\\(([^)]+)\\)/.exec(rgb||'');if(!m)return '#000000';var p=m[1].split(',').map(function(x){return parseFloat(x)});var h=function(n){n=Math.max(0,Math.min(255,Math.round(n||0)));var s=n.toString(16);return s.length===1?'0'+s:s};return '#'+h(p[0])+h(p[1])+h(p[2])}"
    + "function b64ToUtf8(b64){var bin=atob(b64);var bytes=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++){bytes[i]=bin.charCodeAt(i)}return new TextDecoder('utf-8').decode(bytes)}"
    + "function measureBox(el,slideRect){var runs=elementRuns(el);if(!runs.length)return null;var rect=el.getBoundingClientRect();var cs=window.getComputedStyle(el);var fontSizePx=parseFloat(cs.fontSize)||16;var wr=cs.fontWeight;var weight=wr==='bold'?700:wr==='normal'?400:parseInt(wr,10);var bold=!isNaN(weight)&&weight>=600;var italic=cs.fontStyle==='italic'||cs.fontStyle==='oblique';var family=(cs.fontFamily||'').split(',')[0].trim().replace(/^[\"']|[\"']$/g,'');var align=cs.textAlign;var mappedAlign=align==='right'||align==='end'?'right':align==='center'?'center':'left';var lh=cs.lineHeight;var lineHeightPx=(!lh||lh==='normal')?fontSizePx*1.2:parseFloat(lh);var sw=slideRect.width||1;var sh=slideRect.height||1;return {xPct:(rect.left-slideRect.left)/sw*100,yPct:(rect.top-slideRect.top)/sh*100,wPct:rect.width/sw*100,hPct:rect.height/sh*100,fontFamily:family,fontSizePx:fontSizePx,bold:bold,italic:italic,color:toHex(cs.color),align:mappedAlign,lineHeightPx:lineHeightPx,runs:runs}}"
    + "async function measureOneSlide(slideEl){var slots=Array.prototype.slice.call(slideEl.querySelectorAll('[data-slot]'));var mathEls=Array.prototype.slice.call(slideEl.querySelectorAll('.deck-math'));var slideRect=slideEl.getBoundingClientRect();var boxes=[];for(var i=0;i<slots.length;i++){try{var box=measureBox(slots[i],slideRect);if(box)boxes.push(box)}catch(_){}}"
    + "var restore=[];slots.forEach(function(s){restore.push([s,s.style.visibility]);s.style.visibility='hidden'});mathEls.forEach(function(s){restore.push([s,s.style.visibility]);s.style.visibility='hidden'});"
    + "var background='';try{var w=slideEl.offsetWidth,h=slideEl.offsetHeight;background=await htmlToImage.toJpeg(slideEl,{quality:0.9,pixelRatio:2,width:w,height:h,backgroundColor:'#ffffff',fontEmbedCSS:''})}catch(_){}"
    + "restore.forEach(function(pair){pair[0].style.visibility=pair[1]});"
    + "var notes=[];try{var notesAttr=slideEl.getAttribute('data-speaker-notes');if(notesAttr){var parsedNotes=JSON.parse(b64ToUtf8(notesAttr));if(Array.isArray(parsedNotes))notes=parsedNotes.filter(function(n){return typeof n==='string'})}}catch(_){}"
    + "return {background:background,w:slideRect.width,h:slideRect.height,boxes:boxes,notes:notes}}"
    + "window.addEventListener('message',function(e){var d=e&&e.data;if(!d||d.type!=='deck-measure')return;var reply=function(m){m.requestId=d.requestId;try{(e.source||parent).postMessage(m,'*')}catch(_){}};(async function(){try{if(document.fonts&&document.fonts.ready){try{await document.fonts.ready}catch(_){}}var slideEls=Array.prototype.slice.call(document.querySelectorAll('.slide'));if(!slideEls.length){reply({type:'deck-measure-done',ok:false,error:'no-slides'});return}var results=[];for(var i=0;i<slideEls.length;i++){slideEls.forEach(function(s){s.classList.remove('active')});slideEls[i].classList.add('active');await new Promise(function(r){setTimeout(r,16)});results.push(await measureOneSlide(slideEls[i]))}reply({type:'deck-measure-done',ok:true,slides:results})}catch(err){reply({type:'deck-measure-done',ok:false,error:String(err&&err.message||err)})}})()})"
    + "})();";
}

function measureBridgeHtml(): string {
  return `<script data-deck-measure-bridge>${measureBridgeScript()}</script>`;
}

/**
 * Export-mode preparation for the AI Slide Canvas render route: nav bridge + autofit + the inlined rasteriser,
 * export bridge and measurement bridge (no slide transitions — the
 * rasteriser would photograph a half-faded slide).
 */
export function prepareDeckHtmlForExport(html: string, opts: { nonce?: string } = {}): string {
  return injectExportBridge(injectAutofit(injectNavBridge(html, opts.nonce), opts.nonce), opts.nonce);
}

/** Inlines the rasteriser + export bridge + measurement bridge before </body> (export mode only). */
function injectExportBridge(html: string, nonce?: string): string {
  const addition = withNonce(exportLibScript() + exportBridgeScript() + measureBridgeHtml() + EXPORT_READY_BRIDGE, nonce);
  const idx = html.toLowerCase().lastIndexOf("</body>");
  return idx === -1 ? html + addition : html.slice(0, idx) + addition + html.slice(idx);
}
