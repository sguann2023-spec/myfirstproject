const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const hooks = require('./ffmpeg-builder-hooks')
const root = path.resolve(__dirname, '..')
test('packaging rejects missing bundled FFmpeg before packing', async t => {
 const temp = fs.mkdtempSync(path.join(os.tmpdir(),'ffmpeg-hooks-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
 await assert.rejects(hooks.beforePack({electronPlatformName:'win32',arch:1,packager:{projectDir:temp}}),/Missing bundled FFmpeg/)
})
for (const platform of ['darwin','win32']) {
 test(`checks source and packaged binary for ${platform}`, async t => {
  const arch=platform==='darwin'?'arm64':'x64';const name=platform==='win32'?'ffmpeg.exe':'ffmpeg'
  if(!fs.existsSync(path.join(root,'resources/ffmpeg',platform,arch,name))){t.skip('target files not prepared');return}
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ffmpeg-hooks-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
  const c={electronPlatformName:platform,arch:platform==='darwin'?3:1,appOutDir:temp,packager:{projectDir:root,appInfo:{productFilename:'Test'}}}
  await hooks.beforePack(c)
  await assert.rejects(hooks.afterPack(c),/Missing bundled FFmpeg/)
  const base=platform==='darwin'?path.join(temp,'Test.app/Contents/Resources/resources/ffmpeg/darwin'):path.join(temp,'resources/resources/ffmpeg/win32')
  fs.mkdirSync(path.join(base,arch),{recursive:true});fs.copyFileSync(path.join(root,'resources/ffmpeg',platform,arch,name),path.join(base,arch,name))
  await hooks.afterPack(c)
  fs.writeFileSync(path.join(base,arch,name),'corrupt')
  await assert.rejects(hooks.afterPack(c),/SHA256/)
 })
}
test('mac config stages only the target arch FFmpeg slice',()=>{
 const cfg=require('../electron-builder.config.cjs')
 assert.equal(cfg.mac.x64ArchFiles,undefined)
 const entry=cfg.mac.extraResources.find(e=>String(e.from).startsWith('resources/ffmpeg/darwin/'))
 assert.equal(entry.from,'resources/ffmpeg/darwin/${arch}')
 assert.equal(entry.to,'resources/ffmpeg/darwin/${arch}')
})
test('electron-builder verifies all tool hooks before signing resources',async()=>{
 const vm=require('node:vm');const calls=[];const mod={exports:{}}
 const fake={beforePack:async()=>calls.push('probe-before'),afterPack:async()=>calls.push('probe-after')}
 const fakeF={beforePack:async()=>calls.push('mpeg-before'),afterPack:async()=>calls.push('mpeg-after')}
 const fakeD={beforePack:async()=>calls.push('cli-before'),afterPack:async()=>calls.push('cli-after')}
 const sign=Object.assign(async()=>{}, {signResources:async()=>calls.push('resources-sign')})
 vm.runInNewContext(fs.readFileSync(path.join(root,'electron-builder.config.cjs'),'utf8'),{module:mod,process:{env:{EVSIGN_REQUIRED:'1',EVSIGN_LICENSE:'test',EVSIGN_CLIENT_PATH:'test'}},require(name){
  if(name==='./package.json')return require('../package.json')
  if(name==='./channel-branding/index.cjs')return require('../channel-branding/index.cjs')
  if(name==='./util/ffprobe-builder-hooks')return fake
  if(name==='./util/ffmpeg-builder-hooks')return fakeF
  if(name==='./util/douyin-open-cli-builder-hooks')return fakeD
  if(name==='./util/remotion-builder-hooks')return {beforePack:async()=>calls.push('remotion-before'),afterPack:async()=>calls.push('remotion-after')}
  if(name==='./util/packaging-audit.cjs')return {auditAppAsar:()=>calls.push('packaging-audit')}
  if(name==='./util/windows-evsign.cjs')return sign
  if(name==='node:path')return path
  throw new Error(name)
 }})
 await mod.exports.beforePack({});await mod.exports.afterPack({electronPlatformName:'win32',appOutDir:'build/win-unpacked'})
 assert.deepEqual(calls,['remotion-before','probe-before','mpeg-before','cli-before','remotion-after','probe-after','mpeg-after','cli-after','packaging-audit','resources-sign'])
})
