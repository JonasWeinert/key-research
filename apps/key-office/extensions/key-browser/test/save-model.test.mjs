import {test} from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const K=createRequire(import.meta.url)('../src/save-model.js');
test('destinations remember only bounded workspace/collection ids per origin',()=>{
 let preferences={};for(let i=0;i<110;i++)preferences=K.rememberTarget(preferences,`https://site${i}.test`,{workspaceId:`w${i}`,collectionId:'c',token:'secret',html:'private'});
 assert.equal(Object.keys(preferences.sites).length,100);assert.equal(preferences.recent.length,10);assert.equal(JSON.stringify(preferences).includes('secret'),false);
 assert.throws(()=>K.rememberTarget(preferences,'https://site.test/private?token=secret',{workspaceId:'w'}),/valid/);
 assert.equal(K.targetPreferences({sites:{'https://site.test':{workspaceId:42}},recent:[{workspaceId:42}]}).recent.length,0);
});
test('search keeps ancestors and tolerates orphaned and cyclic collections',()=>{
 const rows=[{id:'a',name:'Research',parentId:null},{id:'b',name:'Protein papers',parentId:'a'},{id:'o',name:'Orphan',parentId:'gone'},{id:'c',name:'Cycle',parentId:'d'},{id:'d',name:'Cycle 2',parentId:'c'}];
 assert.deepEqual(K.collectionTree(rows,'protein').map(c=>[c.id,c.depth]),[['a',0],['b',1]]);assert.equal(K.collectionTree(rows).length,5);
});
test('drafts retain explicit metadata edits, authors, notes, tags and PDF choice, dropping foreign state',()=>{
 const draft=K.saveDraft({patch:{title:'Edited'},authors:['Jane Doe'],tags:['AI','AI'],note:'A note',savePdf:true,collectionId:'c',token:'secret'});
 assert.equal(draft.patch.title,'Edited');assert.deepEqual(draft.tags,['AI']);assert.equal(draft.savePdf,true);assert.equal('token'in draft,false);
 assert.throws(()=>K.saveDraft({patch:{filePath:'/private/secret'}}),/Invalid/);assert.throws(()=>K.saveDraft({authors:Array(201).fill('x')}),/Invalid/);
 assert.throws(()=>K.saveDraft({note:'x'.repeat(10001)}),/Invalid/);
 assert.deepEqual(K.creatorNames({creators:[{creator:{family:'Doe',given:'Jane'}}]}),['Jane Doe']);
});
test('drafts carry a section, a version and editors kept apart from the authors',()=>{
 const draft=K.saveDraft({patch:{section:'Opinion',version:'2.1'},editors:['Ann Smith','Ann Smith']});
 assert.deepEqual(draft.patch,{section:'Opinion',version:'2.1'});assert.deepEqual(draft.editors,['Ann Smith']);assert.equal('authors'in draft,false);
 assert.throws(()=>K.saveDraft({editors:Array(201).fill('x')}),/Invalid/);
 const candidate={creators:[{family:'Doe',given:'Jane'},{family:'Smith',given:'Ann',role:'editor'}]};
 assert.deepEqual(K.creatorNames(candidate),['Jane Doe']);assert.deepEqual(K.creatorNames(candidate,'editor'),['Ann Smith']);
});
