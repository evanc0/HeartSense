from playwright.sync_api import sync_playwright
from pathlib import Path
import wave, math, struct, tempfile
temp=tempfile.TemporaryDirectory()
tone=Path(temp.name)/'fixture.wav'
with wave.open(str(tone),'wb') as f:
    f.setparams((1,2,44100,0,'NONE',''))
    def sample(i):
        t=i/441
        burst=lambda x: math.exp(-(t-x)**2/5)
        return int(3000*math.sin(2*math.pi*65*i/44100)*(burst(5)+.6*burst(31)))
    f.writeframes(struct.pack('<35280h',*(sample(i) for i in range(35280)))*20)

with sync_playwright() as p:
    for engine in [p.chromium,p.webkit]:
        print(engine.name,flush=True)
        args=['--use-file-for-fake-audio-capture='+str(tone),'--ignore-certificate-errors','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] if engine==p.chromium else []
        b=engine.launch(args=args,channel='chromium' if engine==p.chromium else None)
        context=b.new_context(ignore_https_errors=engine==p.webkit,viewport={'width':390,'height':844})
        m=context.new_page()
        m.goto('http://127.0.0.1:8080/monitor')
        if engine==p.chromium: context.grant_permissions(['microphone'])
        page=context.new_page()
        page.on('console',lambda msg: print(msg.text,flush=True))
        page.on('pageerror',lambda e: print(e))
        page.goto('https://localhost:8443/')
        page.wait_for_timeout(700)
        print(page.locator('#link').inner_text(),flush=True)
        page.screenshot(path=Path(temp.name)/(engine.name+'.png'))
        if engine==p.chromium:
            page.click('#start')
            page.wait_for_timeout(3000)
            print(page.locator('#reason').inner_text(),page.locator('#params').text_content(),flush=True)
            page.click('#rec',timeout=3000)
            page.wait_for_timeout(6500)
            print('Monitor BPM',m.locator('#bpm').inner_text())
            print(m.locator('#duration').inner_text(),page.locator('#info').text_content(),flush=True)
            assert abs(int(m.locator('#bpm').inner_text())-75)<=3
            assert m.locator('#duration').inner_text()!='00:00'
            page.click('#start')
            with page.expect_download(timeout=4000) as d:
                page.click('#download',timeout=3000)
            with wave.open(str(d.value.path())) as w: print(w.getparams(),flush=True)
        b.close()
