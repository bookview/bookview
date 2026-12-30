/* BookView Excel — dependency-free .xlsx/.xlsm reader + .xlsx writer.
   Macros are never executed; .xlsm is read as workbook XML only.
   Formula cells use cached values stored by Excel/LibreOffice. */
(function(global){
"use strict";
const MAX_BYTES=5*1024*1024, MAX_UNCOMPRESSED=25*1024*1024, MAX_ENTRIES=300, MAX_SHEETS=20, MAX_ROWS=5000, MAX_COLS=64;
function fail(m){throw new Error(m)}
function u16(d,o){return d[o]|(d[o+1]<<8)} function u32(d,o){return (d[o]|(d[o+1]<<8)|(d[o+2]<<16)|(d[o+3]<<24))>>>0}
function decode(bytes){return new TextDecoder("utf-8").decode(bytes)}
function xmlDecode(s){return String(s||"").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(m,e)=>{if(e[0]==="#"){const cp=e[1]==="x"||e[1]==="X"?parseInt(e.slice(2),16):parseInt(e.slice(1),10);if(!(cp>=0&&cp<=0x10ffff)||(cp>=0xd800&&cp<=0xdfff))fail("That workbook is damaged.");return String.fromCodePoint(cp)}return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'"}[e.toLowerCase()]})}
/* Linear attribute scan (Dec 30 stress): the old regex
   backtracked quadratically on a long word-char attribute with
   no "=" (~200ms per 8k-char attr; a crafted sheet/styles part
   took 13s+ to reject). One pass, no backtracking. */
function attrs(s){
 const o={},str=String(s||"");let i=0;const n=str.length;
 const isName=ch=>/[\w:.-]/.test(ch), isSpace=ch=>ch===" "||ch==="\t"||ch==="\n"||ch==="\r";
 while(i<n){
  while(i<n&&(isSpace(str[i])||str[i]==="/"))i++;
  if(i>=n)break;
  const start=i;while(i<n&&isName(str[i]))i++;
  if(i===start){i++;continue}
  const name=str.slice(start,i);
  while(i<n&&isSpace(str[i]))i++;
  if(str[i]!=="=")continue;
  i++;while(i<n&&isSpace(str[i]))i++;
  const q=str[i];if(q!=='"'&&q!=="'")continue;
  i++;const vs=i;while(i<n&&str[i]!==q)i++;
  o[name]=xmlDecode(str.slice(vs,i));
  if(i<n)i++;
 }
 return o;
}
/* Streaming inflate with a hard output cap (Dec 28 external
   review): a crafted 300 KB workbook whose central directory
   understated the expanded size inflated ~300 MB into memory
   before the cap check ran. Read chunk by chunk and abort the
   moment output passes the cap — memory stays bounded by cap. */
async function inflate(bytes,cap){
 if(typeof DecompressionStream==="undefined")fail("Excel decompression is not supported in this browser.");
 const limit=cap||MAX_UNCOMPRESSED;
 const ds=new DecompressionStream("deflate-raw");
 const reader=new Blob([bytes]).stream().pipeThrough(ds).getReader();
 const chunks=[]; let total=0;
 for(;;){
  const {done,value}=await reader.read();
  if(done)break;
  total+=value.length;
  if(total>limit){try{await reader.cancel()}catch(e){} fail("That workbook expands too large to import safely.")}
  chunks.push(value);
 }
 const out=new Uint8Array(total); let off=0;
 for(const c of chunks){out.set(c,off);off+=c.length}
 return out;
}
function countTag(xml,tag,limit,label){
 let n=0,i=0; const needle="<"+tag;
 while((i=xml.indexOf(needle,i))>=0){ n++; if(n>limit)fail(label); i+=needle.length; }
 return n;
}
/* Linear XML preparation (Dec 28 evening stress): the old
   balance guard counted every "/>" in the raw text, so 40,000
   unclosed <c> tags plus "/>" filler inside a comment bypassed
   it and the cell regex went quadratic (~11s, worse at cap).
   One linear pass: strip comments / processing instructions /
   DOCTYPE (entities stay literal, never expand), turn CDATA
   into escaped text, and validate tag balance with a stack —
   counting only REAL tags, respecting quoted attributes.
   Unbalanced, over-deep, over-long-tag, or tag-flooded XML is
   rejected as damaged before any regex parser touches it. */
function xmlPrepare(xml){
 const src=String(xml||""); const out=[]; const stack=[];
 let i=0, tags=0;
 while(i<src.length){
  const lt=src.indexOf("<",i);
  if(lt<0){out.push(src.slice(i));break}
  if(lt>i)out.push(src.slice(i,lt));
  if(src.startsWith("<!--",lt)){
   const end=src.indexOf("-->",lt+4);
   if(end<0)fail("That workbook is damaged.");
   i=end+3; continue;
  }
  if(src.startsWith("<![CDATA[",lt)){
   const end=src.indexOf("]]>",lt+9);
   if(end<0)fail("That workbook is damaged.");
   out.push(src.slice(lt+9,end).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"));
   i=end+3; continue;
  }
  if(src.startsWith("<?",lt)){
   const end=src.indexOf("?>",lt+2);
   if(end<0)fail("That workbook is damaged.");
   i=end+2; continue;
  }
  if(src.startsWith("<!",lt)){ /* DOCTYPE and friends */
   let j=lt+2, depth=0, quote="";
   for(;j<src.length;j++){
    const ch=src[j];
    if(quote){if(ch===quote)quote=""}
    else if(ch==='"'||ch==="'")quote=ch;
    else if(ch==="[")depth++;
    else if(ch==="]")depth--;
    else if(ch===">"&&depth<=0)break;
   }
   if(j>=src.length)fail("That workbook is damaged.");
   i=j+1; continue;
  }
  /* Real tag: find its end respecting quoted attributes. */
  let j=lt+1, quote="";
  for(;j<src.length;j++){
   const ch=src[j];
   if(quote){if(ch===quote)quote=""}
   else if(ch==='"'||ch==="'")quote=ch;
   else if(ch===">")break;
   else if(ch==="<")fail("That workbook is damaged.");
  }
  if(j>=src.length)fail("That workbook is damaged.");
  const tag=src.slice(lt,j+1);
  if(tag.length>8192)fail("That workbook is damaged.");
  if(++tags>2000000)fail("That workbook has too many parts to import safely.");
  const m=/^<(\/?)([A-Za-z_][\w:.-]*)/.exec(tag);
  if(!m)fail("That workbook is damaged.");
  const name=m[2];
  if(m[1]==="/"){
   if(stack.pop()!==name)fail("That workbook is damaged.");
  }else if(!/\/\s*>$/.test(tag)){
   stack.push(name);
   if(stack.length>128)fail("That workbook is damaged.");
  }
  out.push(tag);
  i=j+1;
 }
 if(stack.length)fail("That workbook is damaged.");
 return out.join("");
}
async function unzip(buf,opts={}){
 const d=new Uint8Array(buf); if(d.length>(opts.maxBytes||MAX_BYTES))fail("That Excel file is over 5 MB — split it and import in batches.");
 let eocd=-1; for(let i=d.length-22;i>=Math.max(0,d.length-65557);i--){if(u32(d,i)===0x06054b50){eocd=i;break}}
 if(eocd<0)fail("That is not a valid .xlsx/.xlsm workbook.");
 const count=u16(d,eocd+10), cdSize=u32(d,eocd+12), cdOff=u32(d,eocd+16);
 if(count>(opts.maxEntries||MAX_ENTRIES))fail("That workbook has too many parts to import safely.");
 if(cdOff+cdSize>d.length)fail("That workbook is damaged.");
 const entries=new Map(); let total=0, p=cdOff;
 for(let n=0;n<count;n++){
  if(p+46>d.length||u32(d,p)!==0x02014b50)fail("That workbook is damaged.");
  const method=u16(d,p+10), comp=u32(d,p+20), uncomp=u32(d,p+24), nameLen=u16(d,p+28), extraLen=u16(d,p+30), commentLen=u16(d,p+32), local=u32(d,p+42);
  if(p+46+nameLen+extraLen+commentLen>d.length)fail("That workbook is damaged.");
  if(local+30>d.length||comp>d.length)fail("That workbook is damaged.");
  const name=decode(d.slice(p+46,p+46+nameLen)).replace(/\\/g,"/");
  if(name.includes("..")||name.startsWith("/"))fail("That workbook contains an unsafe path.");
  total+=uncomp; if(total>(opts.maxUncompressed||MAX_UNCOMPRESSED))fail("That workbook expands too large to import safely.");
  if(!entries.has(name))entries.set(name,{method,comp,uncomp,local}); /* duplicate entry: first wins, never override */
  p+=46+nameLen+extraLen+commentLen;
 }
 async function read(name){
  const e=entries.get(name); if(!e)return null;
  if(u32(d,e.local)!==0x04034b50)fail("That workbook is damaged.");
  const nl=u16(d,e.local+26), xl=u16(d,e.local+28), start=e.local+30+nl+xl;
  if(start+e.comp>d.length)fail("That workbook is damaged.");
  const raw=d.slice(start,start+e.comp);
  let out; if(e.method===0){out=raw; if(out.length>(opts.maxUncompressed||MAX_UNCOMPRESSED))fail("That workbook expands too large to import safely.")}
  else if(e.method===8){try{out=await inflate(raw,opts.maxUncompressed||MAX_UNCOMPRESSED)}catch(err){if(err&&/expands too large/.test(err.message))throw err;fail("That workbook is damaged.")}}
  else fail("That workbook uses unsupported compression.");
  if(out.length!==e.uncomp && e.uncomp!==0xffffffff) { /* some writers lie; cap below */ }
  if(out.length>(opts.maxUncompressed||MAX_UNCOMPRESSED))fail("That workbook expands too large to import safely.");
  return out;
 }
 return {entries,read};
}
function colIndex(ref){const m=/^([A-Z]+)/i.exec(ref||"");if(!m)return 0;let n=0;for(const c of m[1].toUpperCase())n=n*26+(c.charCodeAt(0)-64);return n-1}
function excelDate(serial,date1904){
 const base=date1904?Date.UTC(1904,0,1):Date.UTC(1899,11,30);
 const ms=base+Math.round(serial*86400000); const dt=new Date(ms);
 if(isNaN(dt))return String(serial);
 const iso=dt.toISOString(); return serial%1?iso.slice(0,16).replace("T"," "):iso.slice(0,10);
}
function parseStyles(xml){
 const custom={}; let m; const re=/<numFmt\b([^>]*)\/>/g;
 while((m=re.exec(xml||""))){const a=attrs(m[1]);custom[a.numFmtId]=a.formatCode||""}
 const xfs=[]; const block=/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml||"");
 if(block){const r=/<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g;while((m=r.exec(block[1])))xfs.push(attrs(m[1]).numFmtId||"0")}
 return xfs.map(id=>custom[id]||({"14":"yyyy-mm-dd","15":"d-mmm-yy","16":"d-mmm","17":"mmm-yy","18":"h:mm","19":"h:mm:ss","20":"h:mm","21":"h:mm:ss","22":"yyyy-mm-dd h:mm","9":"0%","10":"0.00%","44":"currency","164":"currency"}[id]||""));
}
function formatKind(fmt){
 const f=String(fmt||"").toLowerCase();
 if(/yyyy|yy|mmm|dd|d\/m|m\/d/.test(f)&&!/\$|€|£/.test(f))return "date";
 if(/%/.test(f))return "percent";
 if(/\$|€|£|currency|accounting/.test(f))return "currency";
 return "";
}
function sharedStrings(xml){
 if(!xml)return [];
 xml=xmlPrepare(xml);
 countTag(xml,"si",200000,"That workbook has too many text values to import safely.");
 const out=[]; const re=/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g; let m;
 while((m=re.exec(xml))){let s="";const tr=/<t\b[^>]*>([\s\S]*?)<\/t>/g;let t;while((t=tr.exec(m[1]||""))&&s.length<10000)s+=xmlDecode(t[1].slice(0,10000));out.push(s.slice(0,10000))}
 return out;
}
function cellText(inner){
 let s="";const tr=/<t\b[^>]*>([\s\S]*?)<\/t>/g;let t;while((t=tr.exec(inner))&&s.length<10000)s+=xmlDecode(t[1].slice(0,10000));return s.slice(0,10000);
}
async function parse(buf,opts={}){
 const zip=await unzip(buf,opts);
 const wbBytes=await zip.read("xl/workbook.xml"); if(!wbBytes)fail("That workbook has no sheets.");
 const wb=xmlPrepare(decode(wbBytes)), date1904=/date1904\s*=\s*"(?:1|true)"/i.test(wb);
 const relBytes=await zip.read("xl/_rels/workbook.xml.rels"); const rels={};
 if(relBytes){const re=/<Relationship\b([^>]*)\/>/g;let m;const x=xmlPrepare(decode(relBytes));while((m=re.exec(x))){const a=attrs(m[1]);rels[a.Id]=a.Target}}
 const ssBytes=await zip.read("xl/sharedStrings.xml"); const shared=sharedStrings(ssBytes?decode(ssBytes):"");
 const stBytes=await zip.read("xl/styles.xml"); const formats=parseStyles(stBytes?xmlPrepare(decode(stBytes)):"");
 const sheetDefs=[]; const sre=/<sheet\b([^>]*)\/>/g; let sm;
 while((sm=sre.exec(wb))){const a=attrs(sm[1]);sheetDefs.push({name:a.name||("Sheet "+(sheetDefs.length+1)),rid:a["r:id"],state:a.state||"visible"})}
 if(!sheetDefs.length)fail("That workbook has no sheets.");
 if(sheetDefs.length>(opts.maxSheets||MAX_SHEETS))fail("That workbook has more than 20 sheets — import fewer sheets at a time.");
 const sheets=[], warnings=[];
 for(const def of sheetDefs){
  let target=rels[def.rid]||("worksheets/sheet"+(sheets.length+1)+".xml");
  target=target.replace(/^\//,""); if(!target.startsWith("xl/"))target="xl/"+target.replace(/^\.\//,"");
  const bytes=await zip.read(target); if(!bytes){warnings.push(def.name+": sheet data missing");continue}
  /* xmlPrepare already rejected unbalanced/comment-filler XML
     in linear time; regexes below only see well-formed tags. */
  const xml=xmlPrepare(decode(bytes)), rows=[]; let maxCol=0, formulaNoCache=0, errorCells=0, sharedOob=0;
  countTag(xml,"row",(opts.maxRows||MAX_ROWS)+100,"That sheet has more than 5,000 rows — split it and import in batches.");
  countTag(xml,"c",((opts.maxRows||MAX_ROWS)+1)*(opts.maxCols||MAX_COLS)+1000,"That sheet has too many cells to import safely.");
  const rowRe=/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g; let rm;
  while((rm=rowRe.exec(xml))){
   const ra=attrs(rm[1]||rm[3]||""); const rIdx=ra.r?parseInt(ra.r,10)-1:rows.length;
   if(rIdx>=(opts.maxRows||MAX_ROWS)+1)fail("That sheet has more than 5,000 rows — split it and import in batches.");
   while(rows.length<=rIdx)rows.push([]);
   const row=rows[rIdx]; const inner=rm[2]||"";
   const cellRe=/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let cm;
   while((cm=cellRe.exec(inner))){
    const a=attrs(cm[1]), body=cm[2]||""; const cIdx=a.r?colIndex(a.r):row.length;
    if(cIdx>=(opts.maxCols||MAX_COLS))fail("That sheet has more than 64 columns — remove extra columns and try again.");
    maxCol=Math.max(maxCol,cIdx+1);
    const f=/<f\b[^>]*(?:\/>|>([\s\S]*?)<\/f>)/.exec(body);
    const v=/<v>([\s\S]*?)<\/v>/.exec(body);
    let val="";
    if(a.t==="s"){const si=parseInt(v?v[1]:"",10);if(!(si>=0&&si<shared.length))sharedOob++;val=shared[si]||""}
    else if(a.t==="inlineStr")val=cellText(body);
    else if(a.t==="str")val=v?xmlDecode(v[1].slice(0,10000)).slice(0,10000):"";
    else if(a.t==="b")val=v&&v[1]==="1"?"TRUE":"FALSE";
    else if(a.t==="e"){val="";errorCells++}
    else if(v){
      const num=Number(v[1]); const fmt=formats[parseInt(a.s||"0",10)]||""; const kind=formatKind(fmt);
      if(kind==="date"&&isFinite(num))val=excelDate(num,date1904);
      else if(kind==="percent"&&isFinite(num))val=String(Math.round(num*1000000)/10000)+"%";
      else val=xmlDecode(v[1].slice(0,10000)).slice(0,10000);
    }
    /* Empty cached value (<v></v> / <v/>) is as missing as no <v>. */
    if(f&&(!v||String(v[1]).trim()==="")){formulaNoCache++;val=""}
    row[cIdx]=val;
   }
  }
  rows.forEach(r=>{for(let i=0;i<maxCol;i++)if(r[i]==null)r[i]=""});
  while(rows.length&&rows[rows.length-1].every(x=>String(x).trim()===""))rows.pop();
  if(formulaNoCache)warnings.push(def.name+": "+formulaNoCache+" formula cell(s) had no cached value and imported blank. Open and save in Excel, then retry.");
  if(errorCells)warnings.push(def.name+": "+errorCells+" error cell(s) (#DIV/0! etc.) imported blank.");
  if(sharedOob)warnings.push(def.name+": "+sharedOob+" cell(s) pointed at missing shared text and imported blank.");
  sheets.push({name:def.name,state:def.state,rows,rowCount:Math.max(0,rows.length-1),colCount:maxCol});
 }
 return {sheets,warnings,date1904};
}
function escXml(s){return String(s??"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}
function colName(n){let s="";n++;while(n){const r=(n-1)%26;s=String.fromCharCode(65+r)+s;n=Math.floor((n-1)/26)}return s}
const CRC=(()=>{const t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=CRC[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0}
function zipStore(files){
 const enc=new TextEncoder(); const chunks=[], central=[]; let offset=0;
 const push=(arr,b)=>{arr.push(b)};
 for(const [name,text] of files){
  const nameB=enc.encode(name), data=typeof text==="string"?enc.encode(text):text, crc=crc32(data);
  const h=new Uint8Array(30); const dv=new DataView(h.buffer);
  dv.setUint32(0,0x04034b50,true);dv.setUint16(4,20,true);dv.setUint16(8,0,true);dv.setUint32(14,crc,true);dv.setUint32(18,data.length,true);dv.setUint32(22,data.length,true);dv.setUint16(26,nameB.length,true);
  chunks.push(h,nameB,data);
  const c=new Uint8Array(46); const cv=new DataView(c.buffer);
  cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint32(16,crc,true);cv.setUint32(20,data.length,true);cv.setUint32(24,data.length,true);cv.setUint16(28,nameB.length,true);cv.setUint32(42,offset,true);
  central.push(c,nameB); offset+=30+nameB.length+data.length;
 }
 const cdSize=central.reduce((a,b)=>a+b.length,0);
 const end=new Uint8Array(22); const ev=new DataView(end.buffer);
 ev.setUint32(0,0x06054b50,true);ev.setUint16(8,files.length,true);ev.setUint16(10,files.length,true);ev.setUint32(12,cdSize,true);ev.setUint32(16,offset,true);
 const all=[...chunks,...central,end]; const out=new Uint8Array(all.reduce((a,b)=>a+b.length,0)); let p=0;
 for(const b of all){out.set(b,p);p+=b.length} return out;
}
function dateSerial(iso){const d=new Date(iso+"T00:00:00Z");return Math.round((d-Date.UTC(1899,11,30))/86400000)}
function writeWorkbook(sheets){
 const usedNames=new Set();
 const safeSheets=sheets.slice(0,20).map((s,i)=>{
  /* Sanitize, then de-duplicate: two sheets that sanitize to the
     same name (or the reserved "History") make Excel reject the
     whole workbook. Suffix within the 31-char limit. */
  let name=String(s.name||("Sheet "+(i+1))).replace(/[\\/?*[\]:]/g," ").replace(/[\u0000-\u001F\u007F]/g,"").trim().slice(0,31)||("Sheet "+(i+1));
  if(/^history$/i.test(name))name="History sheet";
  let base=name,n=2;
  while(usedNames.has(name.toLowerCase())){const suf=" ("+n+")";name=base.slice(0,31-suf.length)+suf;n++}
  usedNames.add(name.toLowerCase());
  return {name,rows:s.rows||[],types:s.types||[]};
 });
 const files=[];
 files.push(["[Content_Types].xml",'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+safeSheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join("")+"</Types>"]);
 files.push(["_rels/.rels",'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>']);
 files.push(["xl/workbook.xml",'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+safeSheets.map((s,i)=>'<sheet name="'+escXml(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join("")+"</sheets></workbook>"]);
 files.push(["xl/_rels/workbook.xml.rels",'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+safeSheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join("")+'<Relationship Id="rId'+(safeSheets.length+1)+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>']);
 files.push(["xl/styles.xml",'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>']);
 safeSheets.forEach((sheet,si)=>{
  let xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>';
  sheet.rows.forEach((row,ri)=>{
   xml+='<row r="'+(ri+1)+'">';
   row.forEach((val,ci)=>{
    if(val===""||val==null)return;
    const ref=colName(ci)+(ri+1), type=sheet.types[ci]||"";
    if(ri===0)xml+='<c r="'+ref+'" t="inlineStr" s="1"><is><t>'+escXml(val)+"</t></is></c>";
    else if(type==="currency"&&isFinite(Number(val)))xml+='<c r="'+ref+'" s="2"><v>'+Number(val)+"</v></c>";
    else if(type==="date"&&/^\d{4}-\d{2}-\d{2}$/.test(String(val)))xml+='<c r="'+ref+'" s="3"><v>'+dateSerial(String(val))+"</v></c>";
    else if(type==="number"&&isFinite(Number(val)))xml+='<c r="'+ref+'"><v>'+Number(val)+"</v></c>";
    else xml+='<c r="'+ref+'" t="inlineStr"><is><t>'+escXml(val)+"</t></is></c>";
   });
   xml+="</row>";
  });
  xml+="</sheetData>";
  if(sheet.rows.length)xml+='<autoFilter ref="A1:'+colName(Math.max(0,(sheet.rows[0]||[]).length-1))+sheet.rows.length+'"/>';
  xml+="</worksheet>";
  files.push(["xl/worksheets/sheet"+(si+1)+".xml",xml]);
 });
 return zipStore(files);
}
function rowsToTSV(rows){return rows.map(r=>r.map(v=>String(v??"").replace(/[\t\r\n]+/g," ")).join("\t")).join("\n")}
global.BVExcel={parse,writeWorkbook,rowsToTSV,limits:{MAX_BYTES,MAX_ROWS,MAX_COLS,MAX_SHEETS}};
if(typeof module!=="undefined")module.exports=global.BVExcel;
})(typeof window!=="undefined"?window:globalThis);
