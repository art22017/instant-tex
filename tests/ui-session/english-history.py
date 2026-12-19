"""Entry-point regression: translate known product labels, not stored questions or third-party diagnostics."""
import argparse,json,threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from serve import Host

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--dist',type=Path,required=True);ap.add_argument('--chromium',required=True)
    opt=ap.parse_args();host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    output=[]
    cases=[
        ('Готово','Done'),('Правка отклонена','Edit rejected'),
        ('Прервано','Interrupted'),('Можно проверить правку','This suggestion expired. Request it again.'),('Сервер «Мой сервис» не отвечает: test-42','Сервер «Мой сервис» не отвечает: test-42'),
    ]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True)
            ctx=browser.new_context(viewport={'width':1100,'height':700},locale='ru-RU')
            ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(host.origin()+'/') or r.request.url.startswith(('blob:','data:')) else r.abort())
            pr=ctx.new_page();pr.goto(host.origin()+'/?regression');pr.locator('.cm-content').wait_for()
            for i,(old,expected) in enumerate(cases):
                question=f'Мой вопрос {i}: Готово?';answer='Исходник не изменён. Мои данные: льняной/α.'
                record={'id':f'history-{i}','created':1600000000000,'mode':'ask','turns':[{'mode':'ask','provider':'codex','question':question,'answer':answer,'status':old}]}
                pr.evaluate("(c)=>{localStorage.setItem('instant-tex:disposable-host:1:chats-load',JSON.stringify([c]))}",record)
                pr.reload();pr.locator('.cm-content').wait_for();pr.keyboard.press('Alt+v')
                pr.get_by_role('menuitem',name='Ask about the document…').click()
                pr.get_by_role('button',name='Chat history').click()
                pr.get_by_role('button',name=question,exact=False).click()
                expect(pr.locator('.ai-user').first).to_have_text(question)
                expect(pr.locator('.ai-response').first).to_have_text(answer)
                actual=pr.locator('#ai-status').inner_text()
                output.append({'old':old,'actual':actual,'expected':expected})
            ctx.close();browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print(json.dumps(output,ensure_ascii=False,indent=2))
    if any(v['actual']!=v['expected'] for v in output):raise SystemExit(1)
if __name__=='__main__':main()
