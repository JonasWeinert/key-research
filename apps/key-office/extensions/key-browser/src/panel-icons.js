/* Original 24px line icons, drawn with currentColor and no external assets. */
(function(root){
 const K=root.KeyBrowser??={};
 K.panelIcon=function(doc,name){
  const ns='http://www.w3.org/2000/svg',svg=doc.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.6');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
  const paths={link:['M9 8H7a4 4 0 0 0 0 8h2','M15 8h2a4 4 0 0 1 0 8h-2','M8 12h8'],open:['M13 4h7v7','M20 4 10 14','M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5'],alert:['M12 8v5','M12 17h.01','M10.3 4.5 2.8 18a1.5 1.5 0 0 0 1.3 2h15.8a1.5 1.5 0 0 0 1.3-2L13.7 4.5a2 2 0 0 0-3.4 0Z'],refresh:['M19 8a8 8 0 1 0 1 7','M19 3v5h-5'],document:['M7 3h8l4 4v14H5V3h2','M14 3v5h5','M8 12h8','M8 16h6'],quote:['M5 10h5v7H4v-6c0-4 1-5 5-5','M15 10h5v7h-6v-6c0-4 1-5 5-5'],save:['M12 3v12','M7 10l5 5 5-5','M4 16v5h16v-5'],check:['m5 12 4 4L19 6'],globe:['M3 12h18','M12 3c5 5 5 13 0 18','M12 3c-5 5-5 13 0 18']};
  const add=(tag,attrs)=>{const e=doc.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))e.setAttribute(k,String(v));svg.append(e);};
  if(name==='settings'){
   const points=Array.from({length:32},(_,i)=>{const radius=i%4<2?9:7.3,angle=i*Math.PI/16;return`${(12+Math.cos(angle)*radius).toFixed(2)},${(12+Math.sin(angle)*radius).toFixed(2)}`;});add('polygon',{points:points.join(' ')});add('circle',{cx:12,cy:12,r:3});
  }else {if(name==='globe')add('circle',{cx:12,cy:12,r:9});for(const d of paths[name]??paths.document)add('path',{d});}
  return svg;
 };
 if(typeof module!=='undefined')module.exports=K;
})(globalThis);
