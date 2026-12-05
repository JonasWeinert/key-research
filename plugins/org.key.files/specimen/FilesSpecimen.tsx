import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import ConnectedTextFile from "../ui/ConnectedTextFile";
import TerminalPane from "../ui/TerminalPane";
import OpenIn from "../ui/OpenIn";
import LinkedFileView from "../ui/LinkedFileView";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import "@key/design-system/styles.css";
import "../../../apps/key-office/apps/key/src/renderer/native.css";
import "../ui/files.css";
import "./files-specimen.css";
const original = 'interface Result {\n  title: string;\n  count: number;\n}\n\nfunction summarize(results: Result[]) {\n  return results.map(({ title, count }) => ({\n    title: title.trim(),\n    count: Math.max(0, count),\n  }));\n}\n\nconst results = summarize([\n  { title: "Connected files", count: 12 },\n]);\n';
const languages: Record<string, [string, string]> = { code: ["analysis.ts", original], python: ["analysis.py", "def summarize(values):\n    return sum(values) / len(values)\n"], r: ["analysis.R", "mean <- function(x) sum(x) / length(x)\n"], julia: ["analysis.jl", "function mean(x)\n  sum(x) / length(x)\nend\n"], markdown: ["report.qmd", "# Evidence\n\n```{python}\nprint(42)\n```\n"], yaml: ["project.yaml", "project:\n  name: Research\n  enabled: true\n"] };
let currentLanguage = "code"; let polls = new Map<number, number>(); let nextSession = 0;
let text=original; let disk=1; let conflict=false; const saved:string[]=[];
const revision=()=>({size:text.length,modified:String(disk),identity:"fixture",changed:String(disk),hash:`hash-${disk}`});
const invoke:Invoke=async <T,>(command:string,args:Record<string,unknown>={}) => {
  if(command==="file_run_plan") return { supported: !["csv","large","source-yaml"].includes(String(args.id)), plan: { environment: { id: "venv", title: "Project .venv" }, argv: ["python", "analysis.py"] }, environments: [{ id: "venv", title: "Project .venv" }, { id: "system", title: "System interpreter" }], refreshing: false } as T;
  if(command==="file_run") return { session: ++nextSession, plan: { environment: { id: args.environmentId, title: args.environmentId === "venv" ? "Project .venv" : "System interpreter" }, argv: ["python", "analysis.py"] } } as T;
  if(command==="file_terminal_open") return { session: ++nextSession } as T;
  if(command==="file_terminal_poll") { const session=Number(args.session), count=polls.get(session)??0; polls.set(session,count+1); return { data: Array.from(new TextEncoder().encode(count===0 ? "Key · Research\r\n$ python analysis.py\r\nIndexed 128 records\r\nAll checks passed.\r\n" : "")), dropped: 0, exitCode: count>0 ? 0 : null, eof: count>0 } as T; }
  if(command==="file_terminal_input" || command==="file_terminal_resize" || command==="file_terminal_close") return null as T;
  if(command==="file_text_read") {
    if(args.id==="large") { const offset=Number(args.offset??0); return {text:Array.from({length:120},(_,i)=>`2026-11-30 10:${String(i%60).padStart(2,"0")}:00  INFO  Indexed file ${offset+i}`).join("\n"),encoding:"utf8",revision:{...revision(),size:104857600,hash:null},offset,nextOffset:offset+65536,complete:false,editable:false} as T; }
    return {text:args.id==="csv"?'name,value\n"Quoted, name",12\n"Two\nlines",24\n':text,encoding:"utf8",revision:revision(),offset:0,nextOffset:text.length,complete:true,editable:true} as T;
  }
  if(command==="file_text_save") { if(conflict) throw Error("The file was changed in another app. Reload it before saving.");text=String(args.text); saved.push(text);disk++;return revision() as T; }
  if(command==="file_table_read") return {rows:[["name","value"],["Quoted, name","12"],["Two\nlines","24"]],columns:2,truncated:false} as T;
  throw Error(`Unexpected specimen command ${command}`);
};
// The views call typed actions (item 13); each answers like the command it adapts.
const ROUTES:Record<string,string>={"library.file.text.read":"file_text_read","library.file.text.save":"file_text_save","library.file.table.read":"file_table_read","library.file.run.plan":"file_run_plan","library.file.run":"file_run","library.terminal.open":"file_terminal_open","library.terminal.input":"file_terminal_input","library.terminal.resize":"file_terminal_resize","library.terminal.poll":"file_terminal_poll","library.terminal.close":"file_terminal_close"};
// Open in (os.file.openWith, main's): the applications menu, and nothing to answer once one is chosen.
const openInMenu={apps:[{id:"default",title:"Default app"},{id:"finder",title:"Show in Finder"},{id:"cursor",title:"Cursor"},{id:"code",title:"Visual Studio Code"}],preferred:"cursor"};
// The file's own tab (LinkedFileView): the file and its folder, and nothing linking to it.
const tabFile={id:"code",folderId:"folder",path:"src/analysis.ts",name:"analysis.ts",absPath:"/project/src/analysis.ts",size:original.length,mtime:1,kind:"text",missing:false,indexed:true};
const tabActions:Record<string,unknown>={"library.file.get":tabFile,"library.folder.list":[{id:"folder",path:"/project",name:"Research",tracked:true,indexed:true,missing:false,files:12,indexedFiles:12,pendingFiles:0}],"library.file.prioritize":true,"link.get":{backlinks:[]}};
const action=async(name:string,{workspaceId,...args}:Record<string,unknown>)=>{ if(name==="os.file.openWith") return {menu:args.app===undefined?openInMenu:null}; if(name in tabActions) return tabActions[name]; if(!ROUTES[name]) throw Error(`Unexpected specimen action ${name}`); return invoke(ROUTES[name],args,String(workspaceId)); };
Object.assign(window,{key:{on:()=>()=>{},action,actionWindowId:()=>1},fileSpecimen:{saved,conflict:()=>{conflict=true;disk++;},reset:()=>{conflict=false;text=original;}}});
function Specimen() {
  const [mode,setMode]=useState("code");
  document.documentElement.dataset.theme=new URLSearchParams(location.search).get("theme")==="dark"?"dark":"light";
  const name=mode==="csv"?"results.csv":mode==="large"?"pipeline.log":languages[currentLanguage][0];
  return <main className="kx-files-specimen key-ui-root"><header><span>Workspace / Research / Files</span><OpenIn path={`/project/${name}`} /></header>
    <nav aria-label="Specimen views">{["code","csv","large","tab"].map(value=><button key={value} aria-pressed={mode===value} onClick={()=>{conflict=false;text=original;if(value==="code")currentLanguage="code";setMode(value);}}>{value==="code"?"Source editor":value==="csv"?"CSV file":value==="tab"?"File tab":"100 MB log"}</button>)}<button onClick={()=>{conflict=true;disk++;}}>Simulate external edit</button></nav>
    <label>Language <select aria-label="Specimen language" value={currentLanguage} onChange={event=>{ currentLanguage=event.target.value; text=languages[currentLanguage][1]; conflict=false; setMode(`source-${currentLanguage}`); }}>{Object.entries(languages).map(([id,[name]])=><option value={id} key={id}>{name}</option>)}</select></label>
    <h1>{name}</h1><p className="kx-files-specimen-subtitle">Project files stay in their connected folder.</p>
    {mode==="tab" ? <div className="kx-files-specimen-tab"><LinkedFileView invoke={invoke} workspaceId="specimen" fileId="code" /></div> : <ConnectedTextFile key={mode} workspaceId="specimen" id={mode==="code"?"code":mode} name={name} onBinary={()=>{throw Error("Unexpected binary file");}} />}
    <div data-testid="folder-terminal"><TerminalPane workspaceId="specimen" folderId="folder" title="Terminal · Research" /></div>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Specimen />);
