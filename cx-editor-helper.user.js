// ==UserScript==
// @name         超星富文本答题框兼容助手（OCS）
// @namespace    local.ocs-analysis.cx-editor
// @version      1.0.1
// @license      MIT
// @description  让 OCS 识别超星计算题、简答题的富文本答题框。只同步回填，不发请求，不操作保存或提交按钮。
// @match        https://*.chaoxing.com/*work/doHomeWorkNew*
// @match        https://*.chaoxing.com/*mooc2/work/dowork*
// @run-at       document-start
// @grant        unsafeWindow
// @updateURL    none
// @downloadURL  none
// ==/UserScript==

/*
MIT License

Copyright (c) 2026 EndeeerMan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

(() => {
    'use strict';
    const chapter = /\/work\/doHomeWorkNew\/?$/i.test(location.pathname);
    if (!chapter && !/\/mooc2\/work\/dowork\/?$/i.test(location.pathname)) return;

    const page = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
    const question = chapter ? '.TiMu' : '.questionLi';
    const options = chapter ? 'ul li .after, ul .InpDIV, ul li label:not(.before)'
        : '.answerBg .answer_p, .textDIV, .eidtDiv';
    const marker = 'data-cx-ocs-editor';
    const bridge = '[' + marker + ']';
    const state = new WeakMap();

    // 同一文档仅由一个脚本实例维护接收框，避免隔离环境间重复安装。
    const probe = 'cx-ocs-editor-probe';
    if (!document.dispatchEvent(new Event(probe, { cancelable: true }))) return;
    document.addEventListener(probe, event => event.preventDefault());

    function targetType(root) {
        const type = root.querySelector('input[id^="answertype"]')?.value;
        const title = root.querySelector('.Zy_TItle, .mark_name, h3')?.textContent?.trim().slice(0, 45) || '';
        const label = title.match(/[【\[（(]\s*(计算题|简答题|填空题|单选题|多选题|判断题)/)?.[1];
        // 题头可能采用自定义字体。当前章节页 2 表示填空（也有 UEditor），4 为简答。
        if (label) return label === '计算题' || label === '简答题';
        return type === '7' || type === '4';
    }

    function own(root, selector) {
        return Array.from(root.querySelectorAll(selector)).filter(el =>
            !el.closest(bridge) && el.closest(question) === root);
    }

    function findEditor(root) {
        // 只使用题目内的 UEditor，不按 instants 中的顺序或题号猜测。
        const frames = own(root, '.edui-editor-iframeholder iframe, iframe[id^="ueditor_"], iframe.edui-editor-iframe');
        const editable = own(root, '[contenteditable="true"]').filter(el =>
            !el.closest('.Zy_TItle, .mark_name, .edui-editor-toolbarbox, .InpDIV'));
        if (frames.length + editable.length > 1) return null;
        const areas = own(root, 'textarea').filter(el => !el.disabled && !el.readOnly);
        const fields = areas.filter(el => /^(?:answer|editor|ueditor)/i.test(el.name || el.id));
        const field = fields.length === 1 ? fields[0] : null;
        const frame = frames[0];
        if (frame) {
            const body = frame.contentDocument?.body;
            const ue = Object.values(page.UE?.instants || {}).find(u => u &&
                (u.iframe === frame || (body && u.body === body)));
            return { frame, body, ue, field };
        }
        if (editable.length === 1) return { body: editable[0], field };
        // UEditor 加载前可能仅存在容器。此时先补足 OCS 的选项，等编辑器就绪再写。
        if (own(root, '.edui-editor, script[type="text/plain"][id^="answer"]').length ||
            field?.closest('ul.Zy_ulTk')) return { field };
        return null;
    }

    function paragraphs(text) {
        const div = document.createElement('div');
        for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
            const p = document.createElement('p');
            if (line) p.textContent = line;
            else p.append(document.createElement('br'));
            div.append(p);
        }
        return div;
    }

    function write(root, text) {
        const editor = findEditor(root);
        if (!editor?.body || editor.body.contentEditable === 'false') return false;
        const { frame, body, ue, field } = editor;
        if (frame && !body.isContentEditable && frame.contentDocument.designMode !== 'on') return false;
        if (ue && (ue.isReady === false || ue.body !== body)) return false;

        const content = paragraphs(text);
        if (ue && typeof ue.setContent === 'function') {
            ue.setContent(content.innerHTML);
            if (typeof ue.sync === 'function') {
                ue.sync();
                return true;
            }
        } else {
            body.replaceChildren(...content.childNodes);
        }
        // 部分版本在失焦时才同步，OCS 却可能在此之前读表单。
        const area = ue?.textarea;
        const target = area?.tagName === 'TEXTAREA' && root.contains(area) && !area.closest(bridge) ? area : field;
        if (target) target.value = body.innerHTML;
        return true;
    }

    function remove(root) {
        const record = state.get(root);
        if (!record) return;
        record.observer?.disconnect();
        clearInterval(record.poll);
        clearTimeout(record.retry);
        record.box.remove();
        state.delete(root);
    }

    function install(root) {
        if (!root.isConnected) return remove(root);
        const previous = state.get(root);
        // 题目复制、重绘会保留接收框的标记，却不会复制监听器和轮询计时器。
        for (const box of root.querySelectorAll(':scope > ' + bridge)) {
            if (box !== previous?.box) box.remove();
        }
        const key = root.querySelector('input[id^="answertype"]')?.id;
        if (!targetType(root) || own(root, options).length || own(root, '.blankItemDiv').length ||
            !findEditor(root)) return remove(root);
        if (previous?.box.parentElement === root && previous.key === key) return;
        remove(root);
        if (root.querySelector(bridge)) return;

        // 将接收框置于独立祖父元素中，使 OCS 的单题保存按钮查找范围保持为空。
        const box = document.createElement(chapter ? 'ul' : 'div');
        box.setAttribute(marker, '');
        box.hidden = true;
        box.style.setProperty('display', 'none', 'important');
        const holder = document.createElement(chapter ? 'li' : 'div');
        const receiver = document.createElement('textarea');
        receiver.disabled = true;
        receiver.tabIndex = -1;
        holder.append(receiver);
        box.append(holder);
        const record = { box, key };
        state.set(root, record);

        function accept() {
            const text = receiver.value;
            receiver.value = '';
            if (receiver.firstChild) receiver.textContent = '';
            if (!text.trim()) return;
            clearTimeout(record.retry);
            let attempts = 0;
            function apply() {
                if (!box.isConnected || state.get(root) !== record ||
                    root.querySelector('input[id^="answertype"]')?.id !== key) return;
                try {
                    if (write(root, text)) {
                        box.setAttribute(marker, 'filled');
                        return;
                    }
                } catch (error) {
                    console.warn('[超星富文本] 编辑器写入失败', error);
                    box.setAttribute(marker, 'error');
                    return;
                }
                if (++attempts < 100) record.retry = setTimeout(apply, 100);
                else {
                    box.setAttribute(marker, 'error');
                    console.warn('[超星富文本] 答题框未就绪，请手动核对。');
                }
            }
            apply();
        }

        if (chapter) {
            // OCS 先写 textarea.value，再写 .InpDIV.innerHTML。textarea 按文本解析标签，
            // 监听第二次写入，读取第一次的精确值。随机兜底只有 value 写入，不会触发同步。
            receiver.className = 'InpDIV';
            record.observer = new MutationObserver(accept);
            record.observer.observe(receiver, { childList: true });
        } else {
            // 普通作业只写 .eidtDiv 里的 textarea.value，不派发事件。隔离环境也能读到值。
            const option = document.createElement('div');
            option.className = 'eidtDiv';
            holder.append(option);
            option.append(receiver);
            record.poll = setInterval(() => {
                if (!box.isConnected) remove(root);
                else if (receiver.value) accept();
            }, 100);
        }
        root.append(box);
    }

    function scan(node, action) {
        if (node.nodeType !== 1 && node !== document) return;
        if (node.matches?.(question)) action(node);
        node.querySelectorAll(question).forEach(action);
    }

    const observer = new MutationObserver(records => {
        const changed = new Set();
        for (const r of records) {
            if (r.target.closest?.(bridge)) continue;
            const root = r.target.closest?.(question);
            if (root) changed.add(root);
            for (const n of r.addedNodes) scan(n, el => changed.add(el));
            for (const n of r.removedNodes) scan(n, el => { if (!el.isConnected) remove(el); });
        }
        changed.forEach(install);
    });
    observer.observe(document, { childList: true, subtree: true });
    scan(document, install);
})();
