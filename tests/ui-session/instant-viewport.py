"""Real-wheel regression for the logical position of the continuous preview.

npm run build
python tests/ui-session/instant-viewport.py --dist dist --chromium /path/to/chromium
"""
import argparse
import json
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from serve import Host

VISIBLE = """el => {
    const top=el.getBoundingClientRect().top;
    const block=[...el.querySelectorAll('#rendered>.render-block')].find(n=>n.textContent.trim()&&n.getBoundingClientRect().bottom>top+6);
    return {from:block?.dataset.from,text:block?.textContent.trim().slice(0,52),px:el.scrollTop};
}"""

def mark(page):
    page.wait_for_timeout(240)
    return page.locator('#preview-scroll').evaluate(VISIBLE)

def same(a,b):
    assert a['from']==b['from'] and a['text']==b['text'], (a,b)

def add(page,name,goal):
    source=page.locator('.cm-content')
    source.focus()
    page.keyboard.press('Control+n')
    fragment=page.locator('[data-template=fragment]')
    (fragment if fragment.count() else page.locator('[data-template=empty]')).click()
    draft='\\begin{document}\n\\section{Журнал '+name+'}\n\n'
    for i in range(45):
        key=name+' '+str(i).zfill(3)
        draft+='\\subsection{Темы '+key+'}\n\n'
        draft+='Запись '+key+'. В лабораторном журнале отдельными абзацами записаны результаты серии измерений и обсуждение их погрешности. Итог сравниваем с первым измерением.\n\n'
        draft+='\\begin{equation} E_{'+str(i)+'} = '+str(i)+'\\tag{'+str(i)+'}\\label{eq:'+key.replace(' ','-')+'}\\end{equation}\n\n'
        draft+='Проверка '+key+'. Повторяем измерение для оценки неопределённости и записываем в таблицу.\n\n'
    draft+='\\end{document}'
    page.keyboard.insert_text(draft)
    page.keyboard.press('Control+Home')
    expect(page.locator('#rendered h1')).to_contain_text('Журнал '+name)
    preview=page.locator('#preview-scroll')
    if goal=='formula':
        target=page.locator('[id="tex-eq%3A'+name+'-007"]').locator('xpath=ancestor::div[contains(@class,"render-block")]')
    else:
        target=page.locator('#rendered > .render-block').filter(has_text='Проверка '+name+' 011.')
    # Measure the intended content without moving the page, then use a genuine
    # wheel event to reach it. The fixture never assigns scrollTop.
    delta=target.evaluate("""block => Math.round(block.getBoundingClientRect().top-
        document.getElementById('preview-scroll').getBoundingClientRect().top+9)""")
    assert delta>1000,(name,delta)
    preview.hover(position={'x':70,'y':88})
    page.mouse.wheel(0,delta)
    selected=mark(page)
    assert selected['from']==target.get_attribute('data-from'),(goal,selected)
    return selected

def run(context,url,width):
    errors=[]
    def window():
        p=context.new_page()
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.goto(url)
        p.locator('.cm-content').wait_for()
        p.evaluate('document.fonts.ready')
        return p
    page=window()
    A=add(page,'Alpha','formula')
    B=add(page,'Beta','paragraph')
    source=page.locator('.cm-content')
    source.focus()
    selection=page.evaluate('window.instantDebug.editor.state.selection.toJSON()')
    page.keyboard.press('Control+Shift+f')
    expect(page.locator('#workspace')).to_have_class('preview-only')
    wide_b=mark(page)
    page.keyboard.press('Control+Tab')
    expect(page.locator('#rendered h1')).to_contain_text('Журнал Alpha')
    wide_a=mark(page)
    page.keyboard.press('Control+Tab')
    expect(page.locator('#rendered h1')).to_contain_text('Журнал Beta')
    wide_b_roundtrip=mark(page)
    page.keyboard.press('Control+Shift+f')
    expect(source).to_be_focused()
    split_b=mark(page)
    assert page.evaluate('window.instantDebug.editor.state.selection.toJSON()')==selection
    page.keyboard.press('Control+Tab')
    expect(page.locator('#rendered h1')).to_contain_text('Журнал Alpha')
    split_a=mark(page)
    # Reopen a workspace whose current viewport was captured in the wide mode.
    page.keyboard.press('Control+Shift+f')
    expect(page.locator('#workspace')).to_have_class('preview-only')
    same(A,mark(page))
    page.wait_for_timeout(350)
    page.close()
    page=window()
    expect(page.locator('#rendered h1')).to_contain_text('Журнал Alpha')
    reopened_a=mark(page)
    report={'width':width,'formula_split':[A,split_a,reopened_a],'formula_wide':wide_a,
        'paragraph_split':[B,split_b],'paragraph_wide':[wide_b,wide_b_roundtrip],'errors':errors}
    print(json.dumps(report,ensure_ascii=False),flush=True)
    for a,b in ((A,wide_a),(A,split_a),(A,reopened_a),(B,wide_b),(B,wide_b_roundtrip),(B,split_b)):
        same(a,b)
    # A later manual wheel is not pulled back by background rendering.
    page.locator('#preview-scroll').hover(position={'x':70,'y':88})
    page.mouse.wheel(0,250)
    assert mark(page)['from']!=A['from']
    assert not errors
    page.close()

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--dist',required=True,type=Path)
    p.add_argument('--chromium')
    args=p.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=args.chromium,headless=True,args=['--disable-dev-shm-usage'])
        try:
            for width,height in ((800,560),(1280,800)):
                host=Host(args.dist)
                thread=threading.Thread(target=host.serve_forever,daemon=True)
                thread.start()
                context=browser.new_context(viewport={'width':width,'height':height},reduced_motion='reduce')
                try: run(context,host.origin(),width)
                finally:
                    context.close()
                    host.shutdown()
                    host.server_close()
                    thread.join()
        finally: browser.close()

if __name__=='__main__':
    main()
