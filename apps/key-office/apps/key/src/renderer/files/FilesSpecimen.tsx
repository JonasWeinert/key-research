import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import ConnectedTextFile from "./ConnectedTextFile";
import OpenIn from "./OpenIn";
import type { Invoke } from "../library-api";
import "../native.css";
import "./files.css";
import "./specimen.css";
const original = 'interface Result {\n  title: string;\n  count: number;\n}\n\nfunction summarize(results: Result[]) {\n  return results.map(({ title, count }) => ({\n    title: title.trim(),\n    count: Math.max(0, count),\n  }));\n}\n\nconst results = summarize([\n  { title: "Connected files", count: 12 },\n]);\n';
let text=original; let disk=1; let conflict=false; const saved:string[]=[];
const revision=()=>({size:text.length,modified:String(disk),identity:"fixture",changed:String(disk),hash:`hash-${disk}`});
const invoke:Invoke=async <T,>(command:string,args:Record<string,unknown>={}) => {
  if(command==="file_text_read") {
    if(args.id==="large") { const offset=Number(args.offset??0); return {text:Array.from({length:120},(_,i)=>`2026-11-30 10:${String(i%60).padStart(2,"0")}:00  INFO  Indexed file ${offset+i}`).join("\n"),encoding:"utf8",revision:{...revision(),size:104857600,hash:null},offset,nextOffset:offset+65536,complete:false,editable:false} as T; }
    return {text:args.id==="csv"?'name,value\n"Quoted, name",12\n"Two\nlines",24\n':text,encoding:"utf8",revision:revision(),offset:0,nextOffset:text.length,complete:true,editable:true} as T;
  }
  if(command==="file_text_save") { if(conflict) throw Error("The file was changed in another app. Reload it before saving.");text=String(args.text); saved.push(text);disk++;return revision() as T; }
  if(command==="file_table_read") return {rows:[["name","value"],["Quoted, name","12"],["Two\nlines","24"]],columns:2,truncated:false} as T;
  throw Error(`Unexpected specimen command ${command}`);
};
Object.assign(window,{key:{on:()=>()=>{},fileOpenIn:async(_path:string,application?:string)=>application?undefined:{apps:[{id:"default",title:"Default app"},{id:"finder",title:"Show in Finder"},{id:"cursor",title:"Cursor"},{id:"code",title:"Visual Studio Code"}],preferred:"cursor"}},fileSpecimen:{saved,conflict:()=>{conflict=true;disk++;},reset:()=>{conflict=false;text=original;}}});
function Specimen() {
  const [mode,setMode]=useState("code");
  document.documentElement.dataset.theme=new URLSearchParams(location.search).get("theme")==="dark"?"dark":"light";
  const name=mode==="csv"?"results.csv":mode==="large"?"pipeline.log":"analysis.ts";
  return <main className="kx-files-specimen"><header><span>Workspace / Research / Files</span><OpenIn path={`/project/${name}`} /></header>
    <nav aria-label="Specimen views">{["code","csv","large"].map(value=><button key={value} aria-pressed={mode===value} onClick={()=>{conflict=false;text=original;setMode(value);}}>{value==="code"?"Source editor":value==="csv"?"CSV file":"100 MB log"}</button>)}<button onClick={()=>{conflict=true;disk++;}}>Simulate external edit</button></nav>
    <h1>{name}</h1><p className="kx-files-specimen-subtitle">Project files stay in their connected folder.</p>
    <ConnectedTextFile key={mode} invoke={invoke} workspaceId="specimen" id={mode==="code"?"code":mode} name={name} onBinary={()=>{throw Error("Unexpected binary file");}} />
  </main>;
}
createRoot(document.getElementById("root")!).render(<Specimen />);
