(function(root){
 const K=root.KeyBrowser??={};
 K.readPdf=async function(response,limit=300*1024*1024,onProgress){
  const total=Number(response.headers?.get('content-length'))||0;
  if(!response.ok)throw Error(`The PDF could not be fetched (${response.status})`);
  if(Number(response.headers?.get('content-length'))>limit)throw Error('PDF exceeds 300 MB');
  let blob;
  if(response.body?.getReader){
   const reader=response.body.getReader(),chunks=[];let bytes=0;
   try {for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;onProgress?.(bytes,total);if(bytes>limit){await reader.cancel();throw Error('PDF exceeds 300 MB');}chunks.push(value);}}
   finally{reader.releaseLock();}
   blob=new Blob(chunks,{type:'application/pdf'});
  }else blob=await response.blob();
  if(blob.size>limit)throw Error('PDF exceeds 300 MB');
  if(new TextDecoder('latin1').decode(await blob.slice(0,5).arrayBuffer())!=='%PDF-')throw Error('This response is not a PDF');
  return blob;
 };
 if(typeof module!=='undefined')module.exports=K;
})(globalThis);
