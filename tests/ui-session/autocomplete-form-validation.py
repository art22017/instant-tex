"""Production suggestion controls, disposable native boundary, Russian browser locale."""
import argparse,json,re,threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from serve import Host

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    opt=parser.parse_args();host=Host(opt.dist)
    host.bridge += """
;(()=>{const base=window.__TAURI__.core.invoke,state={phase:'off',device:'cpu',deviceName:'Test CPU',maxTokens:32,
  root:'/fixture/instant-tex/autocomplete',assetReadiness:{model:'present',tokenizer:'present'}},calls=[];
 window.formProbe={calls,state,polls:0};
 window.__TAURI__.core.invoke=async (cmd,args)=>{
   const {command,value}=args;
   if(command==='autocomplete-status'){
     window.formProbe.polls++;if(window.formProbe.failStatus)throw Error('offline fixture');
     return {...state};
   }
   if(command==='autocomplete-folder'){calls.push([command]);return null;}
   if(command==='autocomplete-stop'){calls.push([command]);state.phase='off';return {...state};}
   if(command==='autocomplete-configure'){calls.push([command,value]);if(!Number.isInteger(value.maxTokens)||value.maxTokens<8||value.maxTokens>128)throw Error('Invalid device or maxTokens (8..128)');await new Promise(resolve=>setTimeout(resolve,120));if(value.maxTokens===37)throw Error('Offline adapter: тестовая ошибка');Object.assign(state,value);return {...state};}
   if(command==='autocomplete-start'){calls.push([command,state.maxTokens]);state.phase='on';return {...state};}
   return base(cmd,args);
 };
})();"""
    thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True)
            ctx=browser.new_context(viewport={'width':960,'height':650},locale='ru-RU',reduced_motion='reduce')
            ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(host.origin()+'/') or r.request.url.startswith(('blob:','data:')) else r.abort())
            g=ctx.new_page();g.goto(host.origin()+'/?regression');errors=[];g.on('pageerror',lambda e:errors.append(str(e)))
            def open_panel():
                g.keyboard.press('F10');g.get_by_role('menuitem',name='Inline suggestions…',exact=True).click()
                expect(g.locator('#autocomplete-dialog')).to_be_visible()
            open_panel();length=g.get_by_role('spinbutton',name='Maximum suggestion length');start=g.locator('#autocomplete-start')
            expected='Enter a whole number from 8 to 128.'
            for value in ['', '7', '8.5', '129']:
                length.fill(value);g.keyboard.press('Tab')
                calls=g.evaluate('formProbe.calls')
                assert not calls,('Invalid input incorrectly reached the model:',value,calls)
                expect(start).to_be_disabled();expect(length).to_have_attribute('aria-invalid','true')
                assert length.evaluate('e=>e.validationMessage')==expected
                helper=g.locator('#'+length.get_attribute('aria-describedby'));expect(helper).to_have_text(expected)
                assert length.input_value()==value
                if value=='129':
                    # A status poll has returned; don't overwrite the user's invalid unsaved edit.
                    seen=g.evaluate('formProbe.polls');g.wait_for_function('(n)=>formProbe.polls>n',arg=seen)
                    assert length.input_value()=='129'
            g.keyboard.press('Escape');expect(g.locator('#autocomplete-dialog')).not_to_be_visible();open_panel()
            expect(length).to_have_value('32');expect(start).to_be_enabled()
            for value in [8,128]:
                length.fill(str(value));g.keyboard.press('Tab')
                g.wait_for_function('(n)=>formProbe.state.maxTokens===n',arg=value)
                expect(start).to_be_enabled();expect(length).not_to_have_attribute('aria-invalid','true')
            length.fill('37');start.click();expect(g.locator('#toast')).to_have_text('Offline adapter: тестовая ошибка')
            assert g.evaluate("formProbe.calls.filter(([name])=>name==='autocomplete-start').length")==0
            length.fill('64');start.click();expect(g.locator('#autocomplete-state')).to_have_text('Running on Test CPU',timeout=3000)
            calls=g.evaluate('formProbe.calls');assert [c[1]['maxTokens'] for c in calls if c[0]=='autocomplete-configure']==[8,128,37,64],calls
            assert calls[-1]==['autocomplete-start',64],calls
            assert not errors,errors;print(json.dumps({'invalidValues':['',7,8.5,129],'IPC':calls,'cancelRestoresLastSaved':True}))
            ctx.close()
            # The setup action is usable before the fold on a minimum-size window.
            for scheme in ['light','dark']:
                ctx=browser.new_context(viewport={'width':800,'height':600},color_scheme=scheme,locale='ru-RU',reduced_motion='reduce')
                g=ctx.new_page();g.goto(host.origin()+'/?regression');open_panel()
                state=g.locator('#autocomplete-state');start=g.locator('#autocomplete-start');folder=g.locator('#autocomplete-folder')
                stop=g.locator('#autocomplete-stop')
                def files(model,tokenizer):
                    g.evaluate('([model,tokenizer])=>formProbe.state.assetReadiness={model,tokenizer}',[model,tokenizer])
                expect(start).to_be_enabled()
                files('missing','missing')
                expect(state).to_have_text('Local model not installed.')
                expect(g.locator('#autocomplete-required-files')).to_be_hidden()
                g.get_by_text('Show required files',exact=True).click()
                expect(g.locator('#autocomplete-required-files')).to_contain_text('qwen-base-q4_k_m.gguf and the matching tokenizer.json')
                expect(start).to_be_disabled();expect(start).to_be_hidden()
                expect(folder).to_have_attribute('data-ui-action','primary')
                assert folder.evaluate('e=>e.getBoundingClientRect().bottom<=e.closest("dialog").getBoundingClientRect().bottom')
                # This opens only the simulated local folder; no download or model startup.
                folder.click()
                assert g.evaluate('formProbe.calls')==[['autocomplete-folder']]
                files('present','missing')
                expect(g.locator('#autocomplete-required-files')).to_have_text('Add the matching tokenizer.json to the model folder.')
                g.evaluate('delete formProbe.state.assetReadiness') # older native payload
                expect(state).to_contain_text('Could not check the model files.')
                expect(start).to_be_disabled();expect(folder).to_have_attribute('data-ui-action','primary')
                files('present','present')
                expect(start).to_be_enabled();expect(start).to_have_attribute('data-ui-action','primary')
                expect(state).to_contain_text('files found')
                g.evaluate('formProbe.failStatus=true')
                expect(state).to_contain_text('Could not check the local model.')
                expect(start).to_be_disabled();expect(folder).to_be_visible()
                g.evaluate('formProbe.failStatus=false')
                expect(start).to_be_enabled()
                start.click();expect(stop).to_be_enabled();expect(start).to_be_hidden()
                # Not being able to inspect files must not disable Stop on a running model.
                g.evaluate('formProbe.failStatus=true')
                expect(state).to_contain_text('Could not check the local model.')
                expect(stop).to_be_enabled()
                g.evaluate('formProbe.failStatus=false')
                stop.click();expect(start).to_be_enabled()
                assert g.evaluate('formProbe.calls')==[['autocomplete-folder'],['autocomplete-start',32],['autocomplete-stop']]
                # The visible combobox stages navigation without writing the
                # hidden select until Enter. Esc closes only its listbox.
                device=g.get_by_role('combobox',name='Device',exact=True)
                native_device=g.locator('#autocomplete-device')
                expect(native_device).to_be_hidden()
                expect(device).to_contain_text('CPU')
                device.press('ArrowDown');expect(g.get_by_role('listbox',name='Device',exact=True)).to_be_visible()
                device.press('End');expect(native_device).to_have_value('cpu')
                device.press('Escape');expect(device).to_have_attribute('aria-expanded','false')
                expect(g.locator('#autocomplete-dialog')).to_be_visible()
                assert g.evaluate('formProbe.calls.length')==3
                device.press('ArrowDown');device.press('End');device.press('Enter')
                g.wait_for_function("() => formProbe.state.device==='gpu'")
                expect(device).to_contain_text('GPU (Vulkan)')
                expect(native_device).to_have_value('gpu')
                assert g.evaluate('formProbe.calls.at(-1)')==['autocomplete-configure',{'device':'gpu','maxTokens':32,'inlineMiddle':False}]
                assert g.evaluate("formProbe.calls.filter(c=>c[0]==='autocomplete-start').length")==1
                # Stress the scrollport; the close button and Folder still sit
                # above the options after a real wheel scroll.
                g.set_viewport_size({'width':800,'height':245})
                heading=g.locator('#autocomplete-heading');b=heading.bounding_box()
                dial=g.locator('#autocomplete-dialog').bounding_box();g.mouse.move(dial['x']+16,dial['y']+dial['height']-22)
                g.mouse.wheel(0,320)
                g.wait_for_function('()=>document.getElementById("autocomplete-dialog").scrollTop>0')
                assert abs(heading.bounding_box()['y']-b['y'])<=1
                expect(g.locator('#autocomplete-close')).to_be_visible();expect(folder).to_be_visible()
                ctx.close()
            print('PASS: setup states, old IPC, live discovery, unchanged Start/Stop, and sticky controls at narrow height')
            # Local settings still use the same light/dark workbench palette.
            for scheme in ['light','dark']:
                ctx=browser.new_context(viewport={'width':960,'height':650},color_scheme=scheme,locale='ru-RU')
                g=ctx.new_page();g.goto(host.origin()+'/?regression');open_panel()
                paints=g.locator('#autocomplete-dialog').evaluate('''dialog=>{
                  const style=getComputedStyle(dialog),css=(e,property)=>getComputedStyle(e).getPropertyValue(property);
                  const span=document.createElement('span');dialog.append(span);
                  const colour=(role)=>{span.style.color='var(--'+role+')';return css(span,'color')};
                  const actual=[style.backgroundColor,style.color,css(dialog.querySelector('input[type=number]'),'background-color'),css(dialog.querySelector('small'),'color'),css(dialog.querySelector('#autocomplete-start'),'color'),css(dialog.querySelector('#autocomplete-start'),'background-color')];
                  const field=style.getPropertyValue('--utility-field').trim()?'utility-field':'code';
                  const wanted=['surface','ink',field,'muted','on-accent','accent'].map(colour);span.remove();return [actual,wanted];
                }''')
                assert paints[0]==paints[1],(scheme,paints)
                def lum(css):
                    x=[float(v)/255 for v in re.findall(r'\d+',css)[:3]]
                    return sum(w*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for w,v in zip([.2126,.7152,.0722],x))
                def contrast(a,b):
                    x,y=sorted([lum(a),lum(b)]);return (y+.05)/(x+.05)
                actual=paints[0]
                assert contrast(actual[0],actual[3])>=4.5 and contrast(actual[4],actual[5])>=4.5,(scheme,actual)
                ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();thread.join()

if __name__=='__main__':main()
