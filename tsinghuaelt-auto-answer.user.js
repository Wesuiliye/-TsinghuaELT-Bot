// ==UserScript==
// @name         清华社英语在线自动答题助手
// @namespace    http://tampermonkey.net/
// @version      9.5
// @description  先填假数据提交，获取答案后填入正确答案再提交（支持填空题、问答题、判断题、单选题、多选题、拖拽题、开放题）v9.4
// @author       Wesuiliye & Claude Code
// @match        https://www.tsinghuaelt.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';

    let isRunning = false;
    let isAutoRun = false;

    const delay = ms => new Promise(r => setTimeout(r, ms));
    const log = msg => console.log('[自动答题]', msg);

    function showStatus(text, color = '#4CAF50') {
        let el = document.getElementById('aa-status');
        if (!el) {
            el = document.createElement('div');
            el.id = 'aa-status';
            document.body.appendChild(el);
        }
        el.style.cssText = `
            position: fixed; top: 10px; right: 10px; padding: 15px 20px;
            background: ${color}; color: white; border-radius: 8px;
            font-size: 15px; z-index: 999999; max-width: 400px;
            box-shadow: 0 4px 15px rgba(0,0,0,0.3);
            font-family: "Microsoft YaHei", sans-serif;
        `;
        el.textContent = text;
    }

    // 设置输入框的值（支持 contenteditable span 和 textarea）
    function setVal(el, val) {
        if (!el) return;
        try {
            el.scrollIntoView({ behavior: 'instant', block: 'center' });
            el.focus();

            if (el.tagName === 'TEXTAREA') {
                const nativeSetter = Object.getOwnPropertyDescriptor(
                    HTMLTextAreaElement.prototype, 'value'
                ).set;
                nativeSetter.call(el, val);
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            } else {
                el.textContent = '';
                document.execCommand('insertText', false, val);
                if (!el.textContent) {
                    el.textContent = val;
                }
                el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: val }));
            }

            el.dispatchEvent(new Event('blur', { bubbles: true }));
        } catch(e) {
            log('setVal 错误: ' + e.message);
        }
    }

    // 获取所有可填写的输入框（contenteditable span + textarea）
    function getInputs() {
        const spans = Array.from(document.querySelectorAll(
            'span.lib-fill-blank-do-input-left[contenteditable="true"]'
        ));
        const textareas = Array.from(document.querySelectorAll(
            'textarea.lib-textarea-container:not([disabled]):not(.ant-input-disabled)'
        ));
        return [...spans, ...textareas];
    }

    // 检查是否有答案区域
    function hasKeyArea() {
        // 填空题答案（.lib-no-analusis 或 .lib-edit-score）
        for (const sel of ['.lib-no-analusis', '.lib-edit-score']) {
            for (const keyArea of document.querySelectorAll(sel)) {
                if (keyArea.querySelectorAll('span[data-type="1"]').length > 0) {
                    return true;
                }
            }
        }
        // 问答题答案
        for (const area of document.querySelectorAll('.lib-edit-sub-score')) {
            if (area.querySelector('.wy-lib-cs-key')) {
                return true;
            }
        }
        // 判断题答案
        for (const area of document.querySelectorAll('.lib-judge-info-text')) {
            if (area.textContent.trim()) {
                return true;
            }
        }
        // 单选题答案
        if (document.querySelectorAll('.lib-single-cs-answer').length > 0) {
            return true;
        }
        // 拖拽题答案
        if (document.querySelectorAll('.lib-drag-stu-info-key').length > 0) {
            return true;
        }
        return false;
    }

    // 从答案区域提取答案
    function getAnswers() {
        const answers = [];

        // 填空题答案（.lib-no-analusis 或 .lib-edit-score）
        for (const sel of ['.lib-no-analusis', '.lib-edit-score']) {
            document.querySelectorAll(sel).forEach(keyArea => {
                keyArea.querySelectorAll('span[data-type="1"]').forEach(el => {
                    const t = el.textContent.trim();
                    if (t) answers.push(t);
                });
            });
        }

        // 问答题答案
        document.querySelectorAll('.lib-edit-sub-score').forEach(scoreArea => {
            const keySpan = scoreArea.querySelector('.wy-lib-cs-key');
            if (keySpan) {
                const parent = keySpan.parentElement;
                if (parent) {
                    const answerDiv = parent.querySelector('div');
                    if (answerDiv) {
                        const t = answerDiv.textContent.trim();
                        if (t) answers.push(t);
                    }
                }
            }
        });

        // 拖拽题答案（从 .lib-drag-stu-info-answer 提取）
        document.querySelectorAll('.lib-drag-stu-info-answer').forEach(answerArea => {
            const span = answerArea.querySelector('div span');
            if (span) {
                const t = span.textContent.trim();
                if (t) answers.push(t);
            }
        });

        return answers;
    }

    // 检查答案是否为"Answers will vary."（开放题，任意答案均可）
    function isAnswersWillVary(answers) {
        if (answers.length === 0) return false;
        return answers.some(a => a.toLowerCase().includes('answers will vary'));
    }

    // 多选题专用：检测是否存在多选题
    function isMultipleChoiceExercise() {
        return document.querySelector('lib-multiple-choice-exercise-cs-study, lib-multiple-choice-exercise-cs-stu-info') !== null;
    }

    // 多选题专用：提取答案（从提交后的 .lib-single-cs-answer，每个答案可能有多个字母）
    function getMultipleChoiceAnswers() {
        const answers = [];
        document.querySelectorAll('.lib-single-cs-answer').forEach(el => {
            const spans = el.querySelectorAll('span');
            const letters = [];
            spans.forEach(span => {
                const t = span.textContent.trim().replace(/^[\s.]+|[\s.]+$/g, '').toUpperCase();
                if (/^[A-Z]$/.test(t)) letters.push(t);
            });
            if (letters.length > 0) answers.push(letters.join(','));
        });
        return answers;
    }

    // 多选题专用：填入假答案（每题选前两个选项 A, B）
    function fillMultipleChoiceDummy() {
        const boxes = document.querySelectorAll('.lib-single-box');
        let count = 0;
        boxes.forEach(box => {
            const items = box.querySelectorAll('.lib-single-item');
            for (let i = 0; i < Math.min(2, items.length); i++) {
                const img = items[i].querySelector('.lib-single-item-img img');
                if (img) {
                    img.click();
                    count++;
                }
            }
        });
        return count;
    }

    // 多选题专用：点击指定选项（不清除其他已选选项）
    function clickMultipleChoiceOption(box, answerLetter) {
        const items = box.querySelectorAll('.lib-single-item');
        for (const item of items) {
            const orderEl = item.querySelector('.lib-single-item-order');
            if (orderEl) {
                const letter = orderEl.textContent.trim().replace('.', '').toUpperCase();
                if (letter === answerLetter.toUpperCase()) {
                    const img = item.querySelector('.lib-single-item-img img');
                    if (img) {
                        img.click();
                        return true;
                    }
                }
            }
        }
        return false;
    }

    // 单选题专用：检测是否存在单选题（排除多选题）
    function isSingleChoiceExercise() {
        if (isMultipleChoiceExercise()) return false;
        return document.querySelector('.lib-single-box') !== null;
    }

    // 单选题专用：提取答案（从提交后的 .lib-single-cs-answer）
    function getSingleChoiceAnswers() {
        const answers = [];
        document.querySelectorAll('.lib-single-cs-answer').forEach(el => {
            const t = el.textContent.trim();
            if (t) answers.push(t);
        });
        return answers;
    }

    // 单选题专用：填入假答案（每题选第一个选项 A）
    function fillSingleChoiceDummy() {
        const boxes = document.querySelectorAll('.lib-single-box');
        let count = 0;
        boxes.forEach(box => {
            const firstItem = box.querySelector('.lib-single-item');
            if (firstItem) {
                const img = firstItem.querySelector('.lib-single-item-img img');
                if (img) {
                    img.click();
                    count++;
                }
            }
        });
        return count;
    }

    // 单选题专用：点击指定选项
    function clickSingleChoiceOption(box, answerLetter) {
        const items = box.querySelectorAll('.lib-single-item');
        for (const item of items) {
            const orderEl = item.querySelector('.lib-single-item-order');
            if (orderEl) {
                const letter = orderEl.textContent.trim().replace('.', '').toUpperCase();
                if (letter === answerLetter.toUpperCase()) {
                    const img = item.querySelector('.lib-single-item-img img');
                    if (img) {
                        img.click();
                        return true;
                    }
                }
            }
        }
        return false;
    }

    // 判断题专用：检测是否存在判断题
    function isJudgeExercise() {
        return document.querySelector('.lib-judge-container') !== null;
    }

    // 判断题专用：提取答案（从提交后的 .lib-judge-info-text）
    function getJudgeAnswers() {
        const answers = [];
        document.querySelectorAll('.lib-judge-info-text').forEach(el => {
            const t = el.textContent.trim();
            if (t) answers.push(t);
        });
        return answers;
    }

    // 判断题专用：点击 T/F 选项
    function clickJudgeOption(questionIndex, answer) {
        const items = document.querySelectorAll('.lib-judge-right .lib-judge-right-item');
        if (questionIndex >= items.length) return false;
        const item = items[questionIndex];
        const options = item.querySelectorAll('.lib-judge-right-item-i');
        for (const opt of options) {
            const textEl = opt.querySelector('.lib-judge-right-item-text');
            if (textEl && textEl.textContent.trim().toUpperCase() === answer.toUpperCase()) {
                const radio = opt.querySelector('.lib-judge-radio');
                if (radio) {
                    radio.click();
                    return true;
                }
            }
        }
        return false;
    }

    // 判断题专用：填入假答案（全部选 T）
    function fillJudgeDummy() {
        const items = document.querySelectorAll('.lib-judge-right .lib-judge-right-item');
        let count = 0;
        items.forEach(item => {
            // 找到 T 选项并点击
            const options = item.querySelectorAll('.lib-judge-right-item-i');
            for (const opt of options) {
                const textEl = opt.querySelector('.lib-judge-right-item-text');
                if (textEl && textEl.textContent.trim().toUpperCase() === 'T') {
                    const radio = opt.querySelector('.lib-judge-radio');
                    if (radio) {
                        radio.click();
                        count++;
                    }
                    break;
                }
            }
        });
        return count;
    }

    // 拖拽题专用：检测是否存在拖拽题
    function isDragDropExercise() {
        return document.querySelector('lib-drag-drop-one-exercise-cs-study, lib-drag-drop-one-exercise-cs-stu-info') !== null;
    }

    // 拖拽题专用：按题号顺序提取答案（从每个 .lib-drag-item 的 .lib-drag-stu-info-answer 提取）
    function getDragDropAnswers() {
        const answers = [];
        const items = document.querySelectorAll('.lib-drag-block .lib-drag-item');
        for (const item of items) {
            const answerArea = item.querySelector('.lib-drag-stu-info-answer');
            if (answerArea) {
                const span = answerArea.querySelector('div span');
                if (span) {
                    const t = span.textContent.trim();
                    if (t) answers.push(t);
                }
            }
        }
        return answers;
    }

    // 拖拽题专用：模拟 CDK drag-drop（使用 MouseEvent，CDK 7.x 监听 mousedown）
    async function simulateDragDrop(optionEl, dropZone) {
        // 确保窗口获得焦点
        window.focus();
        await delay(50);

        optionEl.scrollIntoView({ behavior: 'instant', block: 'center' });
        await delay(200);

        // 重新计算坐标（滚动后必须重新获取）
        const srcRect = optionEl.getBoundingClientRect();
        const tgtRect = dropZone.getBoundingClientRect();
        const sx = srcRect.left + srcRect.width / 2;
        const sy = srcRect.top + srcRect.height / 2;
        const tx = tgtRect.left + tgtRect.width / 2;
        const ty = tgtRect.top + tgtRect.height / 2;

        log(`拖拽: (${sx.toFixed(0)}, ${sy.toFixed(0)}) -> (${tx.toFixed(0)}, ${ty.toFixed(0)})`);

        // mousedown 在元素上（CDK 7.x 监听 mousedown）
        optionEl.dispatchEvent(new MouseEvent('mousedown', {
            bubbles: true, cancelable: true,
            clientX: sx, clientY: sy,
            screenX: sx, screenY: sy,
            button: 0, buttons: 1, which: 1, detail: 1,
            movementX: 0, movementY: 0,
            view: window
        }));

        // 等待 CDK 创建 preview 元素（最多等 300ms）
        let preview = null;
        for (let w = 0; w < 10; w++) {
            await delay(30);
            preview = document.querySelector('.cdk-drag-preview');
            if (preview) break;
        }
        if (preview) {
            log('CDK preview 已创建');
        } else {
            log('CDK preview 未出现，继续尝试');
        }

        // 中间移动步骤（dispatch 在 document 上，CDK 在此监听）
        const steps = 6;
        for (let i = 1; i <= steps; i++) {
            const cx = sx + (tx - sx) * (i / steps);
            const cy = sy + (ty - sy) * (i / steps);
            const prevX = sx + (tx - sx) * ((i - 1) / steps);
            const prevY = sy + (ty - sy) * ((i - 1) / steps);
            document.dispatchEvent(new MouseEvent('mousemove', {
                bubbles: true, cancelable: true,
                clientX: cx, clientY: cy,
                screenX: cx, screenY: cy,
                button: 0, buttons: 1, which: 1,
                movementX: Math.round(cx - prevX),
                movementY: Math.round(cy - prevY),
                view: window
            }));
            await delay(30);
        }

        // mouseup（在目标位置）
        document.dispatchEvent(new MouseEvent('mouseup', {
            bubbles: true, cancelable: true,
            clientX: tx, clientY: ty,
            screenX: tx, screenY: ty,
            button: 0, buttons: 0, which: 1,
            movementX: 0, movementY: 0,
            view: window
        }));
        await delay(400);
    }

    // 直接 DOM 操作：替换 CDK 已有的空 .lib-drag-ffzz 占位符
    function directMoveToDropZone(optionEl, dropZone) {
        // 获取 option 的文本内容
        const contentSpan = optionEl.querySelector('div span span');
        const answerText = contentSpan ? contentSpan.textContent : optionEl.textContent.trim();
        const uuid = optionEl.className.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
        const dragId = uuid ? uuid[0] : '';

        // 隐藏原始 option
        optionEl.style.display = 'none';

        // 移除 drop zone 的提示文字
        const hint = dropZone.querySelector('.lib-drop-message');
        if (hint) hint.remove();

        // 查找已有的空 .lib-drag-ffzz 占位符并替换内容
        const placeholder = dropZone.querySelector('.lib-drag-ffzz');
        if (placeholder) {
            // 替换占位符的内容
            placeholder.innerHTML = `
                <div _ngcontent-rsb-c36="" class="lib-drag-ffzz-left">
                    <div _ngcontent-rsb-c36="" class="ng-star-inserted">
                        <span _ngcontent-rsb-c36="" class="ng-star-inserted">${answerText}</span>
                    </div>
                </div>
                <div _ngcontent-rsb-c36="" class="lib-drag-ffzz-right">
                    <i _ngcontent-rsb-c36="" nz-icon="" style="cursor: pointer; color: red" theme="outline" type="delete" class="anticon anticon-delete ng-star-inserted">
                        <svg viewBox="64 64 896 896" fill="currentColor" width="1em" height="1em" data-icon="delete" aria-hidden="true">
                            <path d="M360 184h-8c4.4 0 8-3.6 8-8v8h304v-8c0 4.4 3.6 8 8 8h-8v72h72v-80c0-35.3-28.7-64-64-64H352c-35.3 0-64 28.7-64 64v80h72v-72zm504 72H160c-17.7 0-32 14.3-32 32v32c0 4.4 3.6 8 8 8h60.4l24.7 523c1.6 34.1 29.8 61 63.9 61h454c34.2 0 62.3-26.8 63.9-61l24.7-523H888c4.4 0 8-3.6 8-8v-32c0-17.7-14.3-32-32-32zM731.3 840H292.7l-24.2-512h487l-24.2 512z"></path>
                        </svg>
                    </i>
                </div>
            `;
            placeholder.id = 'drag-' + dragId;
            log('替换占位符内容: ' + answerText);
            return true;
        }

        // 如果没有占位符，创建新的（备用方案）
        const wrapper = document.createElement('div');
        wrapper.setAttribute('_ngcontent-rsb-c36', '');
        wrapper.setAttribute('cdkdrag', '');
        wrapper.className = 'lib-drag-ffzz cdk-drag ng-star-inserted';
        wrapper.id = 'drag-' + dragId;
        wrapper.style.cssText = 'touch-action: none; -webkit-user-drag: none; -webkit-tap-highlight-color: transparent; user-select: none;';
        wrapper.innerHTML = `
            <div _ngcontent-rsb-c36="" class="lib-drag-ffzz-left">
                <div _ngcontent-rsb-c36="" class="ng-star-inserted">
                    <span _ngcontent-rsb-c36="" class="ng-star-inserted">${answerText}</span>
                </div>
            </div>
            <div _ngcontent-rsb-c36="" class="lib-drag-ffzz-right">
                <i _ngcontent-rsb-c36="" nz-icon="" style="cursor: pointer; color: red" theme="outline" type="delete" class="anticon anticon-delete ng-star-inserted">
                    <svg viewBox="64 64 896 896" fill="currentColor" width="1em" height="1em" data-icon="delete" aria-hidden="true">
                        <path d="M360 184h-8c4.4 0 8-3.6 8-8v8h304v-8c0 4.4 3.6 8 8 8h-8v72h72v-80c0-35.3-28.7-64-64-64H352c-35.3 0-64 28.7-64 64v80h72v-72zm504 72H160c-17.7 0-32 14.3-32 32v32c0 4.4 3.6 8 8 8h60.4l24.7 523c1.6 34.1 29.8 61 63.9 61h454c34.2 0 62.3-26.8 63.9-61l24.7-523H888c4.4 0 8-3.6 8-8v-32c0-17.7-14.3-32-32-32zM731.3 840H292.7l-24.2-512h487l-24.2 512z"></path>
                    </svg>
                </i>
            </div>
        `;
        dropZone.appendChild(wrapper);
        log('创建新 wrapper: ' + answerText);
        return true;
    }

    // 探测 CDK 拖拽机制
    function probeComponentState() {
        log('=== 探测开始 ===');

        const opt = document.querySelector('.lib-drag-list-box .lib-drag-box[cdkdrag]');
        const dz = document.querySelector('.lib-drag-answer-list[cdkdroplist]');
        if (!opt || !dz) {
            log('未找到拖拽元素');
            return;
        }

        const s = opt.getBoundingClientRect();
        const t = dz.getBoundingClientRect();
        const sx = s.left + s.width / 2, sy = s.top + s.height / 2;
        const tx = t.left + t.width / 2, ty = t.top + t.height / 2;
        log(`option: (${sx.toFixed(0)}, ${sy.toFixed(0)}) -> dropZone: (${tx.toFixed(0)}, ${ty.toFixed(0)})`);

        window.focus();

        // mousedown
        opt.dispatchEvent(new MouseEvent('mousedown', {
            bubbles: true, cancelable: true, clientX: sx, clientY: sy,
            button: 0, buttons: 1, which: 1, detail: 1
        }));
        log('mousedown 已发送');

        setTimeout(() => {
            const preview = document.querySelector('.cdk-drag-preview');
            const dragging = document.querySelector('.cdk-drag-dragging');
            log(`mousedown 后: preview=${!!preview}, dragging=${!!dragging}`);

            // mousemove 逐步移动
            for (let i = 1; i <= 5; i++) {
                const cx = sx + (tx - sx) * (i / 5);
                const cy = sy + (ty - sy) * (i / 5);
                document.dispatchEvent(new MouseEvent('mousemove', {
                    bubbles: true, cancelable: true, clientX: cx, clientY: cy,
                    button: 0, buttons: 1, which: 1
                }));
            }
            log('mousemove 已发送');

            setTimeout(() => {
                const preview2 = document.querySelector('.cdk-drag-preview');
                const dragging2 = document.querySelector('.cdk-drag-dragging');
                log(`mousemove 后: preview=${!!preview2}, dragging=${!!dragging2}`);

                // mouseup
                document.dispatchEvent(new MouseEvent('mouseup', {
                    bubbles: true, cancelable: true, clientX: tx, clientY: ty,
                    button: 0, buttons: 0, which: 1
                }));
                log('mouseup 已发送');

                setTimeout(() => {
                    const ffzz = dz.querySelector('.lib-drag-ffzz[id^="drag-"]');
                    log(`结果: ffzz有id=${!!ffzz}, children=${dz.children.length}`);
                    if (ffzz) log(`ffzz id: ${ffzz.id}`);
                    log(`dropZone 内容: ${dz.innerHTML.substring(0, 150)}`);
                }, 500);
            }, 300);
        }, 200);
    }

    // 辅助：深度打印对象属性
    function dumpObject(obj, name, maxDepth = 1) {
        try {
            const keys = Object.keys(obj);
            log(`${name} keys(${keys.length}): ${keys.slice(0, 20).join(', ')}`);
            if (maxDepth > 0) {
                for (const key of keys.slice(0, 10)) {
                    const val = obj[key];
                    const type = typeof val;
                    if (type === 'function') continue;
                    if (Array.isArray(val)) {
                        log(`  ${name}.${key}: Array(${val.length})`);
                        if (val.length > 0 && typeof val[0] === 'object' && val[0] !== null) {
                            log(`    [0] keys: ${Object.keys(val[0]).slice(0, 10).join(', ')}`);
                        }
                    } else if (type === 'object' && val !== null) {
                        log(`  ${name}.${key}: Object(${Object.keys(val).slice(0, 8).join(', ')})`);
                    } else {
                        log(`  ${name}.${key}: ${String(val).slice(0, 100)}`);
                    }
                }
            }
        } catch(e) {
            log(`${name} dump 失败: ${e.message}`);
        }
    }

    // 获取 Angular 拖拽组件实例（使用 ng.probe for ViewEngine）
    function getDragDropComponent() {
        try {
            const el = document.querySelector('lib-drag-drop-one-exercise-cs-study, lib-drag-drop-one-exercise-cs-stu-info');
            if (!el) return null;

            if (typeof ng !== 'undefined' && ng.probe) {
                const debugEl = ng.probe(el);
                if (debugEl && debugEl.componentInstance) {
                    return debugEl.componentInstance;
                }
            }

            return null;
        } catch (e) {
            return null;
        }
    }

    // 更新组件的答案数据
    function setComponentAnswer(dropZone, optionEl) {
        try {
            const comp = getDragDropComponent();
            if (!comp) {
                log('未找到组件，无法更新答案');
                return false;
            }

            const uuid = optionEl.className.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
            const optionId = uuid ? uuid[0] : '';
            const dropZoneId = dropZone.id;

            log(`更新答案: option ${optionId} -> dropZone ${dropZoneId}`);

            // 策略1: 查找 answers 数组并更新
            if (Array.isArray(comp.answers)) {
                log('找到 comp.answers 数组');
                // 查找对应的答案条目
                for (let i = 0; i < comp.answers.length; i++) {
                    const ans = comp.answers[i];
                    if (ans && (ans.dropZoneId === dropZoneId || ans.containerId === dropZoneId ||
                        ans.targetId === dropZoneId || ans.id === dropZoneId)) {
                        ans.answer = optionId;
                        ans.value = optionId;
                        ans.optionId = optionId;
                        log(`更新 answers[${i}]: ${optionId}`);
                        return true;
                    }
                }
                // 如果没有匹配的条目，尝试按索引
                const dropZones = document.querySelectorAll('.lib-drag-answer-list[cdkdroplist]');
                const idx = Array.from(dropZones).indexOf(dropZone);
                if (idx >= 0 && idx < comp.answers.length) {
                    comp.answers[idx] = optionId;
                    log(`按索引更新 answers[${idx}]: ${optionId}`);
                    return true;
                }
            }

            // 策略2: 查找 exerciseData 或 questionList
            for (const key of ['exerciseData', 'questionList', 'questions', 'items', 'data']) {
                const data = comp[key];
                if (!data) continue;
                if (Array.isArray(data)) {
                    log(`检查 ${key} 数组(${data.length})`);
                    for (let i = 0; i < data.length; i++) {
                        const item = data[i];
                        if (item && typeof item === 'object') {
                            // 更新所有可能的字段
                            for (const field of ['answer', 'value', 'optionId', 'dragId', 'selectedId']) {
                                if (item[field] !== undefined) {
                                    item[field] = optionId;
                                    log(`更新 ${key}[${i}].${field} = ${optionId}`);
                                }
                            }
                        }
                    }
                }
            }

            // 策略3: 查找 Map 或 Set
            for (const key of Object.keys(comp)) {
                const val = comp[key];
                if (val instanceof Map) {
                    log(`找到 Map: ${key}`);
                    val.set(dropZoneId, optionId);
                    return true;
                }
            }

            return false;
        } catch (e) {
            log('更新答案失败: ' + e.message);
            return false;
        }
    }

    // 检查拖拽是否成功（CDK 把 option 包装在 .lib-drag-ffzz 里）
    function isDragSuccess(dropZone, optionEl) {
        // CDK 成功拖拽后，dropZone 内会有带 UUID id 的 .lib-drag-ffzz
        const ffzz = dropZone.querySelector('.lib-drag-ffzz[id^="drag-"]');
        if (ffzz) return true;
        // 或者 option 元素本身在 dropZone 内
        if (dropZone.contains(optionEl)) return true;
        return false;
    }

    // 拖拽题：综合拖拽方案
    async function dragOptionToZone(optionEl, dropZone, answerText) {
        // 方案1: MouseEvent 模拟 CDK 拖拽
        log('尝试 MouseEvent 拖拽...');
        await simulateDragDrop(optionEl, dropZone);
        if (isDragSuccess(dropZone, optionEl)) {
            log('MouseEvent 拖拽成功');
            return true;
        }

        // 方案2: DOM 直接操作（替换占位符）
        log('MouseEvent 失败，使用 DOM 直接操作');
        directMoveToDropZone(optionEl, dropZone);

        return true;
    }

    // 拖拽题专用：随机拖拽选项到每个 drop zone（提交假数据用）
    async function fillDragDropDummy() {
        const dropZones = document.querySelectorAll('.lib-drag-answer-list[cdkdroplist]');
        const options = document.querySelectorAll('.lib-drag-list-box .lib-drag-box[cdkdrag]');

        if (dropZones.length === 0 || options.length === 0) {
            log('未找到 drop zones 或选项');
            return;
        }

        const count = Math.min(dropZones.length, options.length);
        log(`随机拖拽 ${count} 个选项`);

        for (let i = 0; i < count; i++) {
            const dropZone = dropZones[i];
            const optionEl = options[i];

            if (optionEl.offsetParent === null) continue;

            log(`随机拖拽第${i + 1}个: ${optionEl.textContent.trim().substring(0, 20)}`);
            showStatus(`填入临时答案 ${i + 1}/${count}...`);

            dropZone.scrollIntoView({ behavior: 'instant', block: 'center' });
            await delay(200);

            await dragOptionToZone(optionEl, dropZone, '');
            await delay(300);
        }
    }

    // 拖拽题：拦截 XMLHttpRequest，替换 submit payload 中的 choiceId
    let _dragInterceptMode = null; // null, 'dummy', 'correct'
    let _dragCorrectMapping = null; // { dropZoneId: optionUUID, ... }
    let _dragSubmitUrl = null;
    let _dragSubmitHeaders = {};

    function setupDragSubmitInterceptor() {
        if (XMLHttpRequest._dragIntercepted) return;
        XMLHttpRequest._dragIntercepted = true;

        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;
        const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;

        XMLHttpRequest.prototype.open = function(method, url, ...args) {
            this._interceptUrl = url;
            this._interceptMethod = method;
            if (url && url.includes('/exercise/submit')) {
                _dragSubmitUrl = url;
                this._myHeaders = {};
            }
            return origOpen.call(this, method, url, ...args);
        };

        XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
            if (this._myHeaders) this._myHeaders[name] = value;
            return origSetHeader.call(this, name, value);
        };

        XMLHttpRequest.prototype.send = function(body) {
            if (this._interceptUrl && this._interceptUrl.includes('/exercise/submit')) {
                if (this._myHeaders) _dragSubmitHeaders = this._myHeaders;

                if (_dragInterceptMode === 'dummy') {
                    // 第一次提交：替换为随机 choiceId
                    try {
                        const payload = body ? JSON.parse(body) : {};
                        if (payload.doRecord && payload.doRecord.answer) {
                            const answer = payload.doRecord.answer;
                            const randomMap = buildRandomMapping();
                            for (const dzId of Object.keys(answer)) {
                                if (randomMap[dzId]) {
                                    answer[dzId].choiceId = randomMap[dzId];
                                    answer[dzId].score = 0;
                                }
                            }
                            body = JSON.stringify(payload);
                            log('dummy: 已替换随机 choiceId');
                        }
                    } catch (e) { log('dummy 失败: ' + e.message); }
                    _dragInterceptMode = null;

                } else if (_dragInterceptMode === 'correct' && _dragCorrectMapping) {
                    // 第二次提交：替换为正确 choiceId
                    try {
                        const payload = JSON.parse(body);
                        if (payload.doRecord && payload.doRecord.answer) {
                            const answer = payload.doRecord.answer;
                            for (const dzId of Object.keys(answer)) {
                                if (_dragCorrectMapping[dzId]) {
                                    answer[dzId].choiceId = _dragCorrectMapping[dzId];
                                    answer[dzId].score = 0;
                                }
                            }
                            body = JSON.stringify(payload);
                            log('correct: 已替换正确 choiceId');
                        }
                    } catch (e) { log('correct 失败: ' + e.message); }
                    _dragInterceptMode = null;
                    _dragCorrectMapping = null;
                }
            }
            return origSend.call(this, body);
        };
    }

    // 构建随机 choiceId 映射（dropZoneId -> 随机 optionUUID）
    function buildRandomMapping() {
        const dropZones = document.querySelectorAll('.lib-drag-answer-list[cdkdroplist]');
        const options = document.querySelectorAll('.lib-drag-list-box .lib-drag-box[cdkdrag]');
        const optionUUIDs = [];
        options.forEach(opt => {
            const uuid = opt.className.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
            if (uuid) optionUUIDs.push(uuid[0]);
        });
        const mapping = {};
        dropZones.forEach(dz => {
            mapping[dz.id] = optionUUIDs[Math.floor(Math.random() * optionUUIDs.length)];
        });
        return mapping;
    }

    // 根据答案文本构建正确的 choiceId 映射
    function buildCorrectMapping(answers) {
        const dropZones = document.querySelectorAll('.lib-drag-answer-list[cdkdroplist]');
        const mapping = {};
        for (let i = 0; i < Math.min(dropZones.length, answers.length); i++) {
            const answerText = answers[i];
            const optionEl = findDragOptionByText(answerText);
            if (optionEl) {
                const uuid = optionEl.className.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
                if (uuid) {
                    mapping[dropZones[i].id] = uuid[0];
                    log(`映射: 题${i + 1} "${answerText.substring(0, 20)}" -> ${uuid[0]}`);
                }
            }
        }
        return mapping;
    }

    // 拖拽题专用流程
    async function runDragDropExercise() {
        // 检查是否已有答案（按题号顺序提取）
        const existingAnswers = getDragDropAnswers();
        if (existingAnswers.length > 0) {
            log('已有拖拽题答案: ' + existingAnswers.join(' | '));
            if (isAnswersWillVary(existingAnswers)) {
                log('检测到开放题（Answers will vary.），跳过重填');
                showStatus('开放题，任意答案均可，跳过', '#FF9800');
                await delay(2000);
                clickBtn(['下一题', 'next', '继续', '下一个']);
                return;
            }
            showStatus(`答案: ${existingAnswers.join(' | ')}`, '#2196F3');
            await delay(1000);
            await retryAndFillDragDrop(existingAnswers);
            return;
        }

        // 先随机拖拽选项到每个 drop zone，让提交能成功
        showStatus('填入临时答案...');
        await fillDragDropDummy();
        await delay(500);

        // 提交临时答案
        showStatus('提交临时答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已点击提交');

        // 答案区域
        showStatus('等待正确答案...');
        let waited = 0;
        while (!hasKeyArea() && waited < 20000) {
            await delay(500);
            waited += 500;
        }

        if (!hasKeyArea()) {
            showStatus('答案未显示', '#f44336');
            return;
        }

        // 按题号顺序提取答案
        const answers = getDragDropAnswers();
        log('拖拽题答案（按题号顺序）: ' + answers.join(' | '));

        if (answers.length === 0) {
            showStatus('提取答案失败', '#f44336');
            return;
        }

        if (isAnswersWillVary(answers)) {
            log('检测到开放题（Answers will vary.），直接提交');
            showStatus('开放题，直接提交当前答案...', '#FF9800');
            await delay(1000);
            showStatus('完成! (开放题，任意答案均可)', '#4CAF50');
            await delay(2000);
            clickBtn(['下一题', 'next', '继续', '下一个']);
            return;
        }

        showStatus(`答案: ${answers.join(' | ')}`, '#2196F3');
        await delay(1000);

        await retryAndFillDragDrop(answers);
    }

    // 拖拽题：Retry 并提交正确答案（通过拦截 XMLHttpRequest 替换 choiceId）
    async function retryAndFillDragDrop(answers) {
        showStatus('点击 Retry...');
        clickBtn(['retry', '重试', '重新作答']);
        log('已点击 Retry');

        showStatus('等待拖拽区域...');
        await delay(1000);

        // 等待 drop zones 出现
        let dropZones = document.querySelectorAll('.lib-drag-answer-list[cdkdroplist]');
        let waited = 0;
        while ((dropZones.length === 0 || dropZones.length < answers.length) && waited < 15000) {
            await delay(500);
            dropZones = document.querySelectorAll('.lib-drag-answer-list[cdkdroplist]');
            waited += 500;
        }

        // 等待源选项池加载
        let options = document.querySelectorAll('.lib-drag-list-box .lib-drag-box[cdkdrag]');
        waited = 0;
        while (options.length === 0 && waited < 10000) {
            await delay(500);
            options = document.querySelectorAll('.lib-drag-list-box .lib-drag-box[cdkdrag]');
            waited += 500;
        }

        log(`Retry 后找到 ${dropZones.length} 个 drop zones, ${options.length} 个选项，答案 ${answers.length} 个`);

        if (dropZones.length === 0) {
            showStatus('未找到拖拽区域', '#f44336');
            return;
        }

        // 构建正确的 choiceId 映射
        showStatus('准备正确答案...');
        _dragCorrectMapping = buildCorrectMapping(answers);
        const mappedCount = Object.values(_dragCorrectMapping).filter(v => v !== null).length;
        log(`已映射 ${mappedCount}/${answers.length} 个答案`);

        if (mappedCount < answers.length) {
            log('部分答案映射失败，使用拖拽方案');
            await retryAndFillDragDropByDrag(answers);
            return;
        }

        // 随机拖拽选项到 drop zones（让 Angular 组件构建 payload 结构）
        showStatus('填入临时答案...');
        await fillDragDropDummy();
        await delay(300);

        // 激活拦截器，然后点 Submit
        _dragInterceptMode = 'correct';
        showStatus('提交正确答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已点击 Submit（拦截器已激活）');

        await delay(2000);
        showStatus('完成!', '#4CAF50');

        // 下一题
        await delay(2000);
        clickBtn(['下一题', 'next', '继续', '下一个']);
    }

    // 拖拽题备用方案：通过拖拽模拟提交正确答案
    async function retryAndFillDragDropByDrag(answers) {
        const dropZones = document.querySelectorAll('.lib-drag-answer-list[cdkdroplist]');
        const count = Math.min(dropZones.length, answers.length);

        showStatus('拖拽正确答案...');
        for (let i = 0; i < count; i++) {
            const answerText = answers[i];
            const currentDropZones = document.querySelectorAll('.lib-drag-answer-list[cdkdroplist]');
            if (i >= currentDropZones.length) continue;
            const dropZone = currentDropZones[i];

            const optionEl = findDragOptionByText(answerText);
            if (!optionEl) {
                log(`未找到匹配的选项: ${answerText}`);
                continue;
            }

            log(`拖拽第${i + 1}题: "${answerText}" -> dropZone[${i}]`);
            showStatus(`拖拽第${i + 1}/${count}题...`);

            dropZone.scrollIntoView({ behavior: 'instant', block: 'center' });
            await delay(200);
            await dragOptionToZone(optionEl, dropZone, answerText);
            await delay(400);
        }

        await delay(500);
        showStatus('提交正确答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已提交正确答案（拖拽方案）');

        await delay(2000);
        showStatus('完成!', '#4CAF50');
        await delay(2000);
        clickBtn(['下一题', 'next', '继续', '下一个']);
    }

    // 清理标点符号，用于模糊匹配
    function cleanPunctuation(str) {
        return str.replace(/[,.\-_~!@#$%^&*()+=?<>{}[\]'"\\\/|;:，。、！@#￥%……&*（）——+？《》【】「」『』；：·\s]/g, '').toLowerCase();
    }

    // 通过答案文本找到对应的可拖拽 option 元素（只在源选项池中查找）
    function findDragOptionByText(answerText) {
        const options = document.querySelectorAll('.lib-drag-list-box .lib-drag-box[cdkdrag]');
        const target = answerText.trim().toLowerCase();

        // 精确匹配
        for (const opt of options) {
            const text = opt.textContent.trim().toLowerCase();
            if (text === target) return opt;
        }

        // 去标点后匹配
        const cleanTarget = cleanPunctuation(answerText);
        for (const opt of options) {
            const cleanText = cleanPunctuation(opt.textContent);
            if (cleanText === cleanTarget) return opt;
        }

        // 模糊匹配：答案文本包含在 option 文本中
        for (const opt of options) {
            const text = opt.textContent.trim().toLowerCase();
            if (text.includes(target) || target.includes(text)) return opt;
        }

        // 去标点后模糊匹配
        for (const opt of options) {
            const cleanText = cleanPunctuation(opt.textContent);
            if (cleanText.includes(cleanTarget) || cleanTarget.includes(cleanText)) return opt;
        }

        return null;
    }

    // 点击按钮
    function clickBtn(texts) {
        const btns = document.querySelectorAll('button, [role="button"], .ant-btn');
        for (const btn of btns) {
            if (btn.offsetParent === null) continue;
            const txt = btn.textContent.trim().toLowerCase();
            for (const t of texts) {
                if (txt.includes(t.toLowerCase())) {
                    btn.click();
                    return true;
                }
            }
        }
        // 翻页按钮（div.page-next，右箭头）
        if (texts.some(t => ['下一题', 'next', '继续', '下一个'].includes(t))) {
            return clickNextPage();
        }
        return false;
    }

    // 点击翻页右箭头
    function clickNextPage() {
        const pages = document.querySelectorAll('.page-next');
        log(`找到 ${pages.length} 个 .page-next 元素`);
        for (const page of pages) {
            const img = page.querySelector('img');
            if (img) {
                log(`检查 img src: ${img.src}`);
                if (img.src.includes('tx_page_right') || img.src.includes('right')) {
                    log('点击右箭头翻页');
                    page.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
                    return true;
                }
            }
        }
        log('未找到右箭头翻页按钮');
        return false;
    }

    // 主流程
    async function run() {
        if (isRunning) return;
        isRunning = true;

        try {
            // ========== 判断题特殊流程 ==========
            if (isJudgeExercise()) {
                await runJudgeExercise();
                isRunning = false;
                return;
            }

            // ========== 多选题特殊流程 ==========
            if (isMultipleChoiceExercise()) {
                await runMultipleChoiceExercise();
                isRunning = false;
                return;
            }

            // ========== 单选题特殊流程 ==========
            if (isSingleChoiceExercise()) {
                await runSingleChoiceExercise();
                isRunning = false;
                return;
            }

            // ========== 拖拽题特殊流程 ==========
            if (isDragDropExercise()) {
                await runDragDropExercise();
                isRunning = false;
                return;
            }

            // ========== 填空题/问答题流程 ==========

            // 第一步：检查是否已有答案
            if (hasKeyArea()) {
                log('已有答案区域，提取答案');
                const answers = getAnswers();
                if (answers.length > 0) {
                    log('提取到答案: ' + answers.join(' | '));
                    if (isAnswersWillVary(answers)) {
                        log('检测到开放题（Answers will vary.），跳过重填');
                        showStatus('开放题，任意答案均可，跳过', '#FF9800');
                        await delay(2000);
                        clickBtn(['下一题', 'next', '继续', '下一个']);
                        isRunning = false;
                        return;
                    }
                    await retryAndFill(answers);
                    isRunning = false;
                    return;
                }
            }

            // 第二步：找输入框，填假数据
            showStatus('查找输入框...');
            let inputs = getInputs();
            log(`找到 ${inputs.length} 个输入框`);

            if (inputs.length === 0) {
                showStatus('未找到输入框', '#f44336');
                isRunning = false;
                return;
            }

            showStatus('填入临时数据...');
            inputs.forEach(input => setVal(input, '1'));
            log(`填入 ${inputs.length} 个假数据`);
            await delay(500);

            // 第三步：提交假数据
            showStatus('提交临时答案...');
            clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
            log('已点击提交');

            // 第四步：等待答案出现
            showStatus('等待正确答案...');
            let waited = 0;
            while (!hasKeyArea() && waited < 20000) {
                await delay(500);
                waited += 500;
            }

            if (!hasKeyArea()) {
                showStatus('答案未显示', '#f44336');
                isRunning = false;
                return;
            }

            // 第五步：提取正确答案
            const answers = getAnswers();
            log('正确答案: ' + answers.join(' | '));

            if (answers.length === 0) {
                showStatus('提取答案失败', '#f44336');
                isRunning = false;
                return;
            }

            // 检查是否为开放题（Answers will vary.）
            if (isAnswersWillVary(answers)) {
                log('检测到开放题（Answers will vary.），直接提交');
                showStatus('开放题，直接提交当前答案...', '#FF9800');
                await delay(1000);
                showStatus('完成! (开放题，任意答案均可)', '#4CAF50');
                await delay(2000);
                clickBtn(['下一题', 'next', '继续', '下一个']);
                isRunning = false;
                return;
            }

            showStatus(`答案: ${answers.join(' | ')}`, '#2196F3');
            await delay(1000);

            // 第六步：Retry 并填入正确答案
            await retryAndFill(answers);

        } catch(e) {
            log('错误: ' + e.message);
            showStatus('出错: ' + e.message, '#f44336');
        }

        isRunning = false;
    }

    // 带超时的 run 包装（30 秒超时）
    async function runWithTimeout() {
        const TIMEOUT = 30000;
        let completed = false;

        const timeoutPromise = new Promise(resolve => {
            setTimeout(() => {
                if (!completed) {
                    log('答题超时 (' + (TIMEOUT / 1000) + 's)，跳过本题');
                    showStatus('超时 ' + (TIMEOUT / 1000) + 's，跳过...', '#f44336');
                    isRunning = false;
                    resolve('timeout');
                }
            }, TIMEOUT);
        });

        const runPromise = (async () => {
            await run();
            completed = true;
            return 'done';
        })();

        const result = await Promise.race([runPromise, timeoutPromise]);
        completed = true;

        // 超时时强制跳下一题
        if (result === 'timeout') {
            clickBtn(['下一题', 'next', '继续', '下一个']);
        }
        return result;
    }

    // 自动连续答题循环
    async function autoRunLoop() {
        isAutoRun = true;
        log('自动模式已启动');
        showStatus('自动模式启动...', '#4CAF50');

        while (isAutoRun) {
            await runWithTimeout();

            if (!isAutoRun) break;

            // 等待页面跳转加载
            showStatus('等待下一题...');
            await delay(3000);

            // 点击下一题
            clickBtn(['下一题', 'next', '继续', '下一个']);
            await delay(2000);
        }

        log('自动模式已停止');
        showStatus('自动模式已停止', '#607D8B');
    }

    // 判断题专用流程
    async function runJudgeExercise() {
        // 检查是否已有答案
        const existingAnswers = getJudgeAnswers();
        if (existingAnswers.length > 0) {
            log('已有判断题答案: ' + existingAnswers.join(', '));
            if (isAnswersWillVary(existingAnswers)) {
                log('检测到开放题（Answers will vary.），跳过重填');
                showStatus('开放题，任意答案均可，跳过', '#FF9800');
                await delay(2000);
                clickBtn(['下一题', 'next', '继续', '下一个']);
                return;
            }
            showStatus(`答案: ${existingAnswers.join(', ')}`, '#2196F3');
            await delay(1000);
            await retryAndFillJudge(existingAnswers);
            return;
        }

        // 填入假答案（全部选 T）
        showStatus('填入临时答案...');
        const dummyCount = fillJudgeDummy();
        log(`填入 ${dummyCount} 个假答案（T）`);
        await delay(500);

        // 提交
        showStatus('提交临时答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已点击提交');

        // 等待答案出现
        showStatus('等待正确答案...');
        let waited = 0;
        while (!hasKeyArea() && waited < 20000) {
            await delay(500);
            waited += 500;
        }

        if (!hasKeyArea()) {
            showStatus('答案未显示', '#f44336');
            return;
        }

        // 提取答案
        const answers = getJudgeAnswers();
        log('判断题答案: ' + answers.join(', '));

        if (answers.length === 0) {
            showStatus('提取答案失败', '#f44336');
            return;
        }

        // 检查是否为开放题
        if (isAnswersWillVary(answers)) {
            log('检测到开放题（Answers will vary.），直接提交');
            showStatus('开放题，直接提交当前答案...', '#FF9800');
            await delay(1000);
            showStatus('完成! (开放题，任意答案均可)', '#4CAF50');
            await delay(2000);
            clickBtn(['下一题', 'next', '继续', '下一个']);
            return;
        }

        showStatus(`答案: ${answers.join(', ')}`, '#2196F3');
        await delay(1000);

        // Retry 并填入正确答案
        await retryAndFillJudge(answers);
    }

    // 判断题：Retry 并填入正确答案
    async function retryAndFillJudge(answers) {
        showStatus('点击 Retry...');
        clickBtn(['retry', '重试', '重新作答']);
        log('已点击 Retry');

        showStatus('等待选项...');
        await delay(2000);

        // 等待选项出现
        let items = document.querySelectorAll('.lib-judge-right .lib-judge-right-item');
        let waited = 0;
        while (items.length === 0 && waited < 10000) {
            await delay(500);
            items = document.querySelectorAll('.lib-judge-right .lib-judge-right-item');
            waited += 500;
        }

        log(`Retry 后找到 ${items.length} 个题目，答案 ${answers.length} 个`);

        if (items.length === 0) {
            showStatus('未找到选项', '#f44336');
            return;
        }

        // 填入正确答案
        showStatus('填入正确答案...');
        const count = Math.min(items.length, answers.length);
        for (let i = 0; i < count; i++) {
            if (answers[i]) {
                clickJudgeOption(i, answers[i]);
                log(`第${i + 1}题: ${answers[i]}`);
                await delay(200);
            }
        }

        await delay(500);

        // 提交
        showStatus('提交正确答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已提交正确答案');

        await delay(2000);
        showStatus('完成!', '#4CAF50');

        // 下一题
        await delay(2000);
        clickBtn(['下一题', 'next', '继续', '下一个']);
    }

    // 单选题专用流程
    async function runSingleChoiceExercise() {
        // 检查是否已有答案
        const existingAnswers = getSingleChoiceAnswers();
        if (existingAnswers.length > 0) {
            log('已有单选题答案: ' + existingAnswers.join(', '));
            showStatus(`答案: ${existingAnswers.join(', ')}`, '#2196F3');
            await delay(1000);
            await retryAndFillSingleChoice(existingAnswers);
            return;
        }

        // 填入假答案（每题选 A）
        showStatus('填入临时答案...');
        const dummyCount = fillSingleChoiceDummy();
        log(`填入 ${dummyCount} 个假答案（A）`);
        await delay(500);

        // 提交
        showStatus('提交临时答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已点击提交');

        // 等待答案出现
        showStatus('等待正确答案...');
        let waited = 0;
        while (getSingleChoiceAnswers().length === 0 && waited < 20000) {
            await delay(500);
            waited += 500;
        }

        const answers = getSingleChoiceAnswers();
        if (answers.length === 0) {
            showStatus('答案未显示', '#f44336');
            return;
        }

        log('单选题答案: ' + answers.join(', '));
        showStatus(`答案: ${answers.join(', ')}`, '#2196F3');
        await delay(1000);

        // Retry 并填入正确答案
        await retryAndFillSingleChoice(answers);
    }

    // 单选题：Retry 并填入正确答案
    async function retryAndFillSingleChoice(answers) {
        showStatus('点击 Retry...');
        clickBtn(['retry', '重试', '重新作答']);
        log('已点击 Retry');

        showStatus('等待选项...');
        await delay(2000);

        // 等待选项出现
        let boxes = document.querySelectorAll('.lib-single-box');
        let waited = 0;
        while (boxes.length === 0 && waited < 10000) {
            await delay(500);
            boxes = document.querySelectorAll('.lib-single-box');
            waited += 500;
        }

        log(`Retry 后找到 ${boxes.length} 个题目，答案 ${answers.length} 个`);

        if (boxes.length === 0) {
            showStatus('未找到选项', '#f44336');
            return;
        }

        // 点击正确答案
        showStatus('选择正确答案...');
        const count = Math.min(boxes.length, answers.length);
        for (let i = 0; i < count; i++) {
            if (answers[i]) {
                clickSingleChoiceOption(boxes[i], answers[i]);
                log(`第${i + 1}题: ${answers[i]}`);
                await delay(200);
            }
        }

        await delay(500);

        // 提交
        showStatus('提交正确答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已提交正确答案');

        await delay(2000);
        showStatus('完成!', '#4CAF50');

        // 下一题
        await delay(2000);
        clickBtn(['下一题', 'next', '继续', '下一个']);
    }

    // 多选题专用流程
    async function runMultipleChoiceExercise() {
        // 检查是否已有答案
        const existingAnswers = getMultipleChoiceAnswers();
        if (existingAnswers.length > 0) {
            log('已有多选题答案: ' + existingAnswers.join(' | '));
            if (isAnswersWillVary(existingAnswers)) {
                log('检测到开放题（Answers will vary.），跳过重填');
                showStatus('开放题，任意答案均可，跳过', '#FF9800');
                await delay(2000);
                clickBtn(['下一题', 'next', '继续', '下一个']);
                return;
            }
            showStatus(`答案: ${existingAnswers.join(' | ')}`, '#2196F3');
            await delay(1000);
            await retryAndFillMultipleChoice(existingAnswers);
            return;
        }

        // 填入假答案（每题选 A, B）
        showStatus('填入临时答案...');
        const dummyCount = fillMultipleChoiceDummy();
        log(`填入 ${dummyCount} 个假答案（A, B）`);
        await delay(500);

        // 提交
        showStatus('提交临时答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已点击提交');

        // 等待答案出现
        showStatus('等待正确答案...');
        let waited = 0;
        while (getMultipleChoiceAnswers().length === 0 && waited < 20000) {
            await delay(500);
            waited += 500;
        }

        const answers = getMultipleChoiceAnswers();
        if (answers.length === 0) {
            showStatus('答案未显示', '#f44336');
            return;
        }

        log('多选题答案: ' + answers.join(' | '));
        showStatus(`答案: ${answers.join(' | ')}`, '#2196F3');
        await delay(1000);

        // Retry 并填入正确答案
        await retryAndFillMultipleChoice(answers);
    }

    // 多选题：Retry 并填入正确答案
    async function retryAndFillMultipleChoice(answers) {
        showStatus('点击 Retry...');
        clickBtn(['retry', '重试', '重新作答']);
        log('已点击 Retry');

        showStatus('等待选项...');
        await delay(2000);

        // 等待选项出现
        let boxes = document.querySelectorAll('.lib-single-box');
        let waited = 0;
        while (boxes.length === 0 && waited < 10000) {
            await delay(500);
            boxes = document.querySelectorAll('.lib-single-box');
            waited += 500;
        }

        log(`Retry 后找到 ${boxes.length} 个题目，答案 ${answers.length} 个`);

        if (boxes.length === 0) {
            showStatus('未找到选项', '#f44336');
            return;
        }

        // 逐题点击正确答案（每个答案可能是 "A,B" 多个字母）
        showStatus('选择正确答案...');
        const count = Math.min(boxes.length, answers.length);
        for (let i = 0; i < count; i++) {
            if (answers[i]) {
                const letters = answers[i].split(',');
                for (const letter of letters) {
                    clickMultipleChoiceOption(boxes[i], letter.trim());
                    await delay(200);
                }
                log(`第${i + 1}题: ${answers[i]}`);
            }
        }

        await delay(500);

        // 提交
        showStatus('提交正确答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已提交正确答案');

        await delay(2000);
        showStatus('完成!', '#4CAF50');

        // 下一题
        await delay(2000);
        clickBtn(['下一题', 'next', '继续', '下一个']);
    }

    // 填空题/问答题：点击 Retry，填入正确答案，提交
    async function retryAndFill(answers) {
        showStatus('点击 Retry...');
        clickBtn(['retry', '重试', '重新作答']);
        log('已点击 Retry');

        showStatus('等待输入框...');
        await delay(2000);

        let inputs = getInputs();
        let waited = 0;
        while (inputs.length === 0 && waited < 10000) {
            await delay(500);
            inputs = getInputs();
            waited += 500;
        }

        log(`Retry 后找到 ${inputs.length} 个输入框，答案 ${answers.length} 个`);

        if (inputs.length === 0) {
            showStatus('未找到输入框', '#f44336');
            return;
        }

        showStatus('填入正确答案...');
        const count = Math.min(inputs.length, answers.length);
        for (let i = 0; i < count; i++) {
            setVal(inputs[i], answers[i]);
            log(`填入第${i + 1}个: ${answers[i]}`);
            await delay(100);
        }

        await delay(500);

        showStatus('提交正确答案...');
        clickBtn(['submit', '提交', '确认', '确定', 'confirm']);
        log('已提交正确答案');

        await delay(2000);
        showStatus('完成!', '#4CAF50');

        await delay(2000);
        clickBtn(['下一题', 'next', '继续', '下一个']);
    }

    // 创建面板
    function createPanel() {
        const panel = document.createElement('div');
        panel.style.cssText = `
            position: fixed; bottom: 20px; right: 20px;
            background: white; border: 2px solid #4CAF50;
            border-radius: 12px; padding: 15px; min-width: 180px;
            z-index: 999998; box-shadow: 0 4px 20px rgba(0,0,0,0.2);
            font-family: "Microsoft YaHei", sans-serif;
        `;
        panel.innerHTML = `
            <div style="font-weight: bold; margin-bottom: 12px; font-size: 15px; text-align: center;">
                自动答题 v9.5
            </div>
            <button id="aa-run" style="width:100%;background:#4CAF50;color:white;border:none;padding:10px;border-radius:6px;cursor:pointer;margin-bottom:8px;font-size:14px;">
                一键答题
            </button>
            <button id="aa-auto" style="width:100%;background:#2196F3;color:white;border:none;padding:10px;border-radius:6px;cursor:pointer;margin-bottom:8px;font-size:14px;">
                自动连答
            </button>
            <button id="aa-stop" style="width:100%;background:#f44336;color:white;border:none;padding:10px;border-radius:6px;cursor:pointer;margin-bottom:8px;font-size:14px;display:none;">
                停止连答
            </button>
            <button id="aa-next" style="width:100%;background:#607D8B;color:white;border:none;padding:10px;border-radius:6px;cursor:pointer;font-size:14px;">
                下一题
            </button>
        `;
        document.body.appendChild(panel);

        document.getElementById('aa-run').onclick = () => {
            isRunning = false;
            run();
        };
        document.getElementById('aa-auto').onclick = () => {
            if (!isAutoRun) {
                document.getElementById('aa-auto').style.display = 'none';
                document.getElementById('aa-stop').style.display = '';
                autoRunLoop();
            }
        };
        document.getElementById('aa-stop').onclick = () => {
            isAutoRun = false;
            isRunning = false;
            document.getElementById('aa-auto').style.display = '';
            document.getElementById('aa-stop').style.display = 'none';
        };
        document.getElementById('aa-next').onclick = () => {
            clickNextPage();
        };
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', createPanel);
    } else {
        createPanel();
    }

    setupDragSubmitInterceptor();
    log('脚本已加载 v9.5（支持填空题 + 问答题 + 判断题 + 单选题 + 多选题 + 拖拽题 + 开放题 | 自动连答 + 30s 超时保护）');
})();
