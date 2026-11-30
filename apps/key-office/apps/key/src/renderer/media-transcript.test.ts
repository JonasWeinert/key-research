// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {activeCue,cueRange} from "./media-transcript";
import {MediaTranscript} from "./MediaTranscript";
it("resolves overlapping cue ranges and follows playback in bounded pages",async()=>{
 const cues=Array.from({length:250},(_,i)=>({start:i*2,end:i*2+3,text:`Caption ${i}`}));expect(activeCue(cues,2.5)).toBe(1);expect(cueRange(cues,2,1)).toEqual({kind:"time",start:2,end:7});
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);const seek=vi.fn(),annotate=vi.fn(),el=document.createElement("div"),root=createRoot(el);
 await act(async()=>root.render(React.createElement(MediaTranscript,{cues,time:244,onSeek:seek,onAnnotate:annotate})));
 expect(el.querySelectorAll('[data-cue]')).toHaveLength(100);expect(el.querySelector('[aria-current="true"]')?.getAttribute("data-cue")).toBe("122");
 await act(async()=>el.querySelector<HTMLButtonElement>('[aria-label="Annotate caption 123"]')!.click());expect(annotate).toHaveBeenCalledWith({kind:"time",start:244,end:247},"Caption 122");
 await act(async()=>el.querySelector<HTMLButtonElement>('[aria-label="Seek to 4:04"]')!.click());expect(seek).toHaveBeenCalledWith({kind:"time",start:244,end:247});await act(async()=>root.unmount());el.remove();
});
import {MediaAnnotations} from "./MediaAnnotations";
it("saves transcript comments and edits and deletes existing time annotations",async()=>{
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);const el=document.createElement("div"),root=createRoot(el),save=vi.fn(async(_a:unknown)=>{}),remove=vi.fn(async()=>{});
 const annotation={id:"a",documentId:"s",anchor:{kind:"time" as const,start:2,end:4},text:"Quoted caption",comment:"Original",color:"orange",createdAt:1,updatedAt:1};
 document.body.append(el);
 const props={sourceId:"s",annotations:[annotation],onCloseDraft:()=>{},onSave:save,onDelete:remove,onReveal:()=>{},onCopy:async()=>{}};
 await act(async()=>root.render(React.createElement(MediaAnnotations,props)));
 const click=async(text:string)=>act(async()=>[...el.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent===text)!.click());
 await click("Edit");const input=el.querySelector("textarea")!;expect(input.value).toBe("Original");
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(input,"Revised");input.dispatchEvent(new Event("input",{bubbles:true}));});
 await click("Save annotation");expect(save.mock.calls[0][0]).toMatchObject({id:"a",comment:"Revised",anchor:{start:2,end:4},createdAt:1});
 await click("Delete");expect(remove).toHaveBeenCalledWith("a");
 await act(async()=>root.render(React.createElement(MediaAnnotations,{...props,draft:{anchor:{kind:"time",start:8},text:"New quote"}})));
 await click("Save annotation");expect(save.mock.calls[1][0]).toMatchObject({documentId:"s",text:"New quote",anchor:{start:8}});await act(async()=>root.unmount());el.remove();
});
