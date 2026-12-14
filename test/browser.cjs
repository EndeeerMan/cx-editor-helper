// node --test test/browser.cjs。使用独立的临时浏览器，所有页面请求都由本地 fixture 响应。
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { chapterReplaySource } = require('./ocs.cjs');
const script = readFileSync(path.join(__dirname, '..', 'cx-editor-helper.user.js'), 'utf8');
const chapter = '/mooc-ans/work/doHomeWorkNew';
const options = 'ul li .after, ul .InpDIV, ul li label:not(.before)';
let browser;
before(async () => {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
});
after(async () => { await browser?.close(); });

async function fixture(t, html, pathname = chapter) {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const errors = [];
    t.after(async () => {
        try {
            assert.deepEqual(errors, []);
            assert.deepEqual(await page.evaluate(() => actions), []);
        } finally {
            await page.close();
        }
    });
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><meta charset="utf-8"><form>' + html + '</form>'
    }));
    await page.addInitScript({ content: script });
    await page.goto('https://fixture.chaoxing.com' + pathname);
    await page.evaluate(() => {
        window.actions = [];
        document.addEventListener('click', () => actions.push('click'), true);
        document.addEventListener('submit', e => { e.preventDefault(); actions.push('submit'); }, true);
    });
    return page;
}

async function replay(page, id, answers) {
    const raw = JSON.stringify(answers);
    return page.evaluate('(' + chapterReplaySource + ')(document.getElementById(' +
        JSON.stringify(id) + '), ' + JSON.stringify(raw) + ')');
}

function markup(id, type = 7, label = '计算题', inner = '') {
    return '<div class="TiMu" id="' + id + '"><div class="Zy_TItle">1【' + label + '】</div>' +
        '<input type="hidden" id="answertype' + id + '" value="' + type + '">' +
        inner + '</div>';
}

function editor(id) {
    return '<div class="edui-editor"><div class="edui-editor-iframeholder"><iframe id="ueditor_' +
        id + '"></iframe></div></div><textarea hidden name="answer' + id + '"></textarea>';
}

async function ready(page, id, fakeUE = true) {
    await page.evaluate(({ id, fakeUE }) => {
        const root = document.getElementById(id);
        const iframe = root.querySelector('iframe');
        const body = iframe.contentDocument.body;
        body.contentEditable = 'true';
        if (fakeUE) {
            window.UE ??= { instants: {} };
            UE.instants[id] = {
                iframe, body, isReady: true,
                textarea: root.querySelector('textarea[name]'),
                setContent(html) { body.innerHTML = html; this.times = (this.times || 0) + 1; },
                sync() { this.textarea.value = body.innerHTML; this.synced = true; }
            };
        }
    }, { id, fakeUE });
}

const read = (page, id) => page.evaluate(id => {
    const root = document.getElementById(id);
    const frame = root.querySelector('iframe');
    const body = frame.contentDocument.body;
    return {
        text: Array.from(body.children, p => p.textContent).join('\n'),
        html: body.innerHTML, form: root.querySelector('textarea[name]').value,
        times: window.UE?.instants[id]?.times, synced: window.UE?.instants[id]?.synced
    };
}, id);

test('原版 OCS 回放，计算题、简答和两个填空互不干扰', async t => {
    const page = await fixture(t, markup('a', 7, '计算题', editor('a')) +
        markup('b', 4, '简答题', editor('b')) +
        markup('c', 2, '填空题', '<ul><li><div class="InpDIV">甲</div></li><li><div class="InpDIV">乙</div></li></ul>'));
    await ready(page, 'b');
    await ready(page, 'a');
    assert.deepEqual(await page.locator('.TiMu').evaluateAll((qs, opt) =>
        qs.map(q => q.querySelectorAll(opt).length), options), [1, 1, 2]);
    const long = '（1）x<y，a & b；|a|=3 # C++\n\n（2）原式为 3√7。';
    const [a, b] = await Promise.all([replay(page, 'a', ['第一组', '第二组']), replay(page, 'b', [long])]);
    assert.deepEqual(a, { finish: true, count: 1, answers: ['第一组 第二组'] });
    assert.deepEqual(b, { finish: true, count: 1, answers: [long] });
    for (const [id, text] of [['a', '第一组 第二组'], ['b', long]]) {
        const result = await read(page, id);
        assert.equal(result.text, text);
        assert.equal(result.form, result.html);
        assert.ok(result.synced);
        assert.equal(result.times, 1);
    }
    assert.deepEqual(await page.locator('#c .InpDIV').allTextContents(), ['甲', '乙']);
    assert.deepEqual(await page.evaluate(() => Array.from(new FormData(document.forms[0]).keys())), ['answera', 'answerb']);
    assert.equal(await page.locator('[data-cx-ocs-editor]:visible').count(), 0);
});

test('延迟加载、重复回填、随机兜底和特殊字符', async t => {
    const page = await fixture(t, markup('late', 2, '简答题', '<div class="edui-editor"></div>'));
    await replay(page, 'late', ['稍后到达']);
    await page.locator('#late .edui-editor').evaluate((el, html) => el.outerHTML = html, editor('late'));
    await ready(page, 'late', false);
    await page.waitForFunction(() => document.querySelector('#late textarea[name]').value.includes('稍后到达'));
    await page.evaluate(() => { document.querySelector('#late .InpDIV').value = '模拟随机占位符'; });
    await page.waitForTimeout(150);
    assert.equal((await read(page, 'late')).text, '稍后到达');
    const literal = 'x<2 && x>0 </textarea><img src=x onerror="window.bad=1"> &amp; 3';
    await replay(page, 'late', [literal]);
    const result = await read(page, 'late');
    assert.equal(result.text, literal);
    assert.equal(result.form, result.html);
    assert.equal(await page.locator('img').count(), 0);
    assert.equal(await page.frameLocator('#late iframe').locator('img').count(), 0);
    await replay(page, 'late', ['\\frac{1}{2}']);
    assert.equal((await read(page, 'late')).text, '1/2');
});

test('忽略原生选项、无关题型、多个编辑器和未初始化的只读页面', async t => {
    const page = await fixture(t,
        markup('a', 2, '填空题', editor('a')) +
        markup('b', 0, '单选题', editor('b')) +
        markup('c', 4, '简答题', '<ul><li><label>原选项</label></li></ul>' + editor('c')) +
        markup('d', 7, '计算题', editor('d1') + editor('d2')) +
        markup('e', 7, '计算题', '<p>只读答案</p>'));
    assert.equal(await page.locator('[data-cx-ocs-editor]').count(), 0);
    assert.equal((await replay(page, 'e', ['无框'])).finish, false);
});

test('重新渲染题目后无重复选项，原生支持出现时撤下兼容框', async t => {
    const page = await fixture(t, '<div id="list"></div>');
    const html = markup('q', 7, '计算题', editor('q'));
    await page.locator('#list').evaluate((el, html) => el.innerHTML = html, html);
    await page.evaluate(script);
    await page.locator('#list').evaluate((el, html) => el.innerHTML = html, html);
    assert.equal(await page.locator('#q [data-cx-ocs-editor]').count(), 1);
    await page.locator('#q').evaluate(el => el.insertAdjacentHTML('beforeend', '<ul><li><div class="InpDIV"></div></li></ul>'));
    assert.equal(await page.locator('#q [data-cx-ocs-editor]').count(), 0);
});

test('复制已回填的题目再渲染时，接收框重新绑定且不继承旧状态', async t => {
    const page = await fixture(t, markup('q', 7, '计算题', editor('q')));
    await ready(page, 'q');
    await replay(page, 'q', ['旧内容']);
    await page.evaluate(script);
    await page.locator('#q').evaluate(root => root.replaceWith(root.cloneNode(true)));
    await ready(page, 'q');
    const box = page.locator('#q [data-cx-ocs-editor]');
    assert.equal(await box.count(), 1);
    assert.equal(await box.getAttribute('data-cx-ocs-editor'), '');
    await replay(page, 'q', ['新内容']);
    const result = await read(page, 'q');
    assert.equal(result.text, '新内容');
    assert.equal(result.form, result.html);
    assert.equal(result.times, 1);
});

test('同题混合 iframe 和独立可编辑区域时，两个草稿都保留', async t => {
    const html = editor('q') + '<div contenteditable="true">草稿乙</div>';
    const page = await fixture(t, markup('q', 7, '计算题', html));
    await ready(page, 'q');
    await page.evaluate(() => UE.instants.q.setContent('<p>草稿甲</p>'));
    assert.equal((await replay(page, 'q', ['不应回填'])).finish, false);
    assert.equal((await read(page, 'q')).text, '草稿甲');
    assert.equal(await page.locator('#q [contenteditable]').textContent(), '草稿乙');
});

test('普通作业缺失选项时的 .eidtDiv 写入路径', async t => {
    const save = '<button type="button" onclick="saveQuestion()">保存</button>';
    const page = await fixture(t, markup('work', 4, '简答题', editor('work') + save).replace('TiMu', 'questionLi'),
        '/mooc2/work/dowork');
    await ready(page, 'work');
    assert.equal(await page.locator('#work .eidtDiv').evaluate(el =>
        el.parentElement.parentElement.querySelector('[onclick*=saveQuestion]') === null), true);
    await page.locator('#work .eidtDiv textarea').evaluate(el => el.value = '分点一\n分点二');
    await page.waitForFunction(() => document.querySelector('#work textarea[name]').value.includes('分点一'));
    const result = await read(page, 'work');
    assert.equal(result.text, '分点一\n分点二');
    assert.equal(result.form, result.html);
});

test('填空与计算题混排，跨脚本环境回放，不匹配原生填空', async t => {
    const blank = '<div class="blankItemDiv"><div class="InpDIV"></div><div class="textDIV">' +
        editor('blank') + '</div></div>';
    const question = id => markup(id, 7, '密文', '<ul class="Zy_ulTk"><li>' + editor(id) + '</li></ul>');
    const page = await fixture(t,
        markup('one', 2, '密文', '<ul><li>' + blank + blank + '</li></ul>') +
        markup('two', 2, '密文', '<ul><li>' + blank + '</li></ul>') +
        ['x', 'y', 'z'].map(question).join(''));
    for (const id of ['x', 'y', 'z']) await ready(page, id);
    assert.deepEqual(await page.locator('.TiMu').evaluateAll((qs, opt) =>
        qs.map(q => q.querySelectorAll(opt).length), options), [2, 1, 1, 1, 1]);
    const session = await page.context().newCDPSession(page);
    const { frameTree } = await session.send('Page.getFrameTree');
    const { executionContextId } = await session.send('Page.createIsolatedWorld',
        { frameId: frameTree.frame.id, worldName: '模拟另一本用户脚本' });
    const raw = JSON.stringify(['(1) |a|=3√7；(2) x<y']);
    const r = await session.send('Runtime.evaluate', {
        contextId: executionContextId,
        expression: '(' + chapterReplaySource + ')(document.querySelector("#z"), ' + JSON.stringify(raw) + ')',
        awaitPromise: true, returnByValue: true
    });
    assert.equal(r.exceptionDetails, undefined);
    assert.equal(r.result.value.finish, true);
    assert.equal((await read(page, 'z')).text, JSON.parse(raw)[0]);
    for (const id of ['x', 'y']) assert.equal((await read(page, id)).text, '');
    assert.equal(await page.locator('ul.Zy_ulTk .InpDIV').count(), 0);
});

test('保留 UEditor 的同步格式，缺少接口时不碰评语字段', async t => {
    const page = await fixture(t, markup('u', 4, '密文', editor('u')) +
        markup('v', 7, '计算题', editor('v').replace('answerv', 'comment')));
    await ready(page, 'u');
    await ready(page, 'v', false);
    await page.evaluate(() => {
        UE.instants.u.sync = function () { this.textarea.value = this.body.textContent; };
        document.querySelector('[name=comment]').value = '保留内容';
    });
    await replay(page, 'u', ['保留格式']);
    await replay(page, 'v', ['测试内容']);
    assert.equal((await read(page, 'u')).form, '保留格式');
    assert.equal((await read(page, 'v')).form, '保留内容');
});
