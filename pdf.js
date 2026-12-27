/* Writes a PDF: one JPEG per page, with the recognised words laid invisibly over it so that it can be searched and copied. */
{
/* A font with one blank glyph, and a map that points every character at it (both deflated). */
const FONT='eNqVUT1LA0EQfbN7iRpEGxHLQywEv1BEUghqCssEItjqcp53kLvLEROInaWFhT/DIp2FFhaCP8G/IOgPOG3P2c1GTRDEd8zsvHdzc293QQBKuICEWztY29j92CsDtMjqsRerFJPYZ37FfDmIzk9hQA86hb46WXm6qXLd49gKWZDztMr1C8dCGLe7lJn+S05O1PSU/f5e81h1Uwh+QOPM3UTF/lJt/Zn5I/NW2jxrsy+G2NTzoL1yBGWvdzS9/Q4p3/Tb18Pbu5+rhdST+79j4uZ6X9m3MgQazLYQGIWkjK5RgIN/YofxR4v75UwY38AMZzKrgzmjG0d5bmLYfRFVqxD7G+xCYIwZ2Y6CmUvOBCslvtN+LTCFWVsXtV6JVNKo+0EnUi1UEEEhQQN1+AjQMbz16+mMniY+AYDNPJk=',FONT_LEN=600,MAP='eNrtwTEBAAAAwqD1T+1hDaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAbgAeAAE=';
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)),enc=s=>new TextEncoder().encode(s);
const hex=s=>{let o='';for(let i=0;i<s.length;i++)o+=s.charCodeAt(i).toString(16).padStart(4,'0');return o};
const n=v=>+v.toFixed(2);
const TOUNI='/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend';

/* pages: [{jpeg:Uint8Array, w, h, a4, words:[[text,x0,y0,x1,y1],...]}] in image pixels. */
self.makePDF=(pages,title,when=new Date())=>{
  const parts=[],at=[];let len=0;
  const put=x=>{const b=typeof x==='string'?enc(x):x;parts.push(b);len+=b.length};
  const obj=(id,dict,stream)=>{at[id]=len;put(id+' 0 obj\n'+dict);if(stream){put('\nstream\n');put(stream);put('\nendstream')}put('\nendobj\n')};
  put('%PDF-1.5\n');put(Uint8Array.of(37,226,227,207,211,10));
  const first=9,ids=pages.map((_,i)=>first+i*3);
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
  obj(2,`<< /Type /Pages /Count ${pages.length} /Kids [${ids.map(i=>i+' 0 R').join(' ')}] >>`);
  const p=v=>String(v).padStart(2,'0');
  obj(3,`<< /Title <FEFF${hex(title)}> /Producer (Scanner) /CreationDate (D:${when.getUTCFullYear()}${p(when.getUTCMonth()+1)}${p(when.getUTCDate())}${p(when.getUTCHours())}${p(when.getUTCMinutes())}${p(when.getUTCSeconds())}Z) >>`);
  obj(4,'<< /Type /Font /Subtype /Type0 /BaseFont /Blank /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 8 0 R >>');
  obj(5,'<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Blank /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 6 0 R /DW 500 /CIDToGIDMap '+(first+pages.length*3)+' 0 R >>');
  obj(6,'<< /Type /FontDescriptor /FontName /Blank /Flags 5 /FontBBox [0 -200 500 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 /FontFile2 7 0 R >>');
  const font=bytes(FONT),map=bytes(MAP),uni=enc(TOUNI);
  obj(7,`<< /Length ${font.length} /Length1 ${FONT_LEN} /Filter /FlateDecode >>`,font);
  obj(8,`<< /Length ${uni.length} >>`,uni);
  pages.forEach((g,i)=>{
    const id=ids[i],land=g.w>g.h,long=841.89;let W=land?long:long*g.w/g.h,H=land?long*g.h/g.w:long;
    if(g.a4){W=land?841.89:595.28;H=land?595.28:841.89}
    const k=W/g.w,l=H/g.h;let c=`q ${n(W)} 0 0 ${n(H)} 0 0 cm /Im Do Q\n`;
    if(g.words?.length){c+='BT 3 Tr\n';for(const[t,x0,y0,x1,y1]of g.words){const fs=Math.max(1,(y1-y0)*l),w=(x1-x0)*k;if(!t||w<=0)continue;
      c+=`/F ${n(fs)} Tf ${n(100*w/(t.length*.5*fs))} Tz 1 0 0 1 ${n(x0*k)} ${n(H-y1*l+fs*.2)} Tm <${hex(t+' ')}> Tj\n`}c+='ET'}
    const s=enc(c);
    obj(id,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(W)} ${n(H)}] /Contents ${id+1} 0 R /Resources << /XObject << /Im ${id+2} 0 R >> /Font << /F 4 0 R >> >> >>`);
    obj(id+1,`<< /Length ${s.length} >>`,s);
    obj(id+2,`<< /Type /XObject /Subtype /Image /Width ${g.w} /Height ${g.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${g.jpeg.length} >>`,g.jpeg)});
  const last=first+pages.length*3;obj(last,`<< /Length ${map.length} /Filter /FlateDecode >>`,map);
  const x=len;put(`xref\n0 ${last+1}\n0000000000 65535 f \n`);for(let i=1;i<=last;i++)put(String(at[i]).padStart(10,'0')+' 00000 n \n');
  put(`trailer\n<< /Size ${last+1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts,{type:'application/pdf'});
};
}
