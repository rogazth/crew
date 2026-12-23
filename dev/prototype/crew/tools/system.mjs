// The language's guard: surfaces use the kit's scale and pieces, and never draw their own. `node tools/system.mjs`; exit 1 on any break.
// Corners: var(--r1..r4), 50%, 999px, inherit, or 0 to 4px (a glyph's own shape). Type: var(--fs-*) or the scale. Fields: only .fld, .find, .inp.
import fs from "node:fs"; const R=new URL("..",import.meta.url).pathname; const out=[];
const css=["kit","app","surfaces"].flatMap(d=>fs.readdirSync(R+d).filter(f=>f.endsWith(".css")).map(f=>d+"/"+f)), js=["app","surfaces"].flatMap(d=>fs.readdirSync(R+d).filter(f=>f.endsWith(".js")).map(f=>d+"/"+f));
const okR=t=>/^(var\(--(r[1-4]|body-r)(, 0)?\)|50%|999px|inherit|0|[0-4](\.\d+)?px)$/.test(t);
/* What a page inside the browser, a drawing of a sheet or the prototype's own bar draws is not the app's language. */
const foreign=/\.(site|serp|glob|pills|days|buy|wbtn|leaf|lines|cells|osnote|osicon|ost|hero|shot|wshot|big)\b|#bar|\.set\b|kbd|\.story/;
for(const f of css){ let sel="",buf=[]; fs.readFileSync(R+f,"utf8").split("\n").forEach((l,i)=>{ if(l.trimEnd().endsWith("{")){sel=[...buf,l.replace("{","").trim()].join(" ");buf=[];} else if(l.trimEnd().endsWith(",")) buf.push(l.trim()); else buf=[];
  const m=l.match(/^\s*(border-radius|font-size|font-weight): (.*?);/); if(!m||foreign.test(sel)) return; const v=m[2].replace(/ !important/,"");
  const bad= m[1]==="border-radius" ? !v.startsWith("calc(") && !v.split(/ (?![^(]*\))/).every(okR) : m[1]==="font-size" ? /^[\d.]+px$/.test(v)&&!["16px"].includes(v) : false;
  if(bad) out.push(`${f}:${i+1}  ${sel}  ${m[1]}: ${v}`); }); }
for(const f of js) fs.readFileSync(R+f,"utf8").split("\n").forEach((l,i)=>{ for(const m of l.matchAll(/<(input|textarea)\b([^>]*)/g)){ if(/type="(range|file|checkbox)"|aria-label="Message"|data-chfree|data-term|data-ren/.test(m[2])) continue; /* the composer, the answer inside a .find, a terminal line and a name being changed in its row are not forms */ if(!/class="[^"]*\b(fld|inp|find)\b/.test(m[2])) out.push(`${f}:${i+1}  a field drawn by hand: ${m[0].slice(0,110)}`); } });
console.log(out.join("\n")||"one language: corners, type and fields all come from the kit"); process.exit(out.length?1:0);
