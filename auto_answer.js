// ==UserScript==
// @name         学习通弹题自动答题（DeepSeek AI）
// @namespace    autoAnswer
// @version      2.0.0
// @description  监听tkTopic弹题，AI/随机双模式自动答题并提交
// @author       Custom
// @match        *://*.chaoxing.com/*
// @match        *://*.edu.cn/*
// @match        *://*.nbdlib.cn/*
// @match        *://*.hnsyu.net/*
// @match        *://*.gdhkmooc.com/*
// @connect      api.deepseek.com
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    const STRATEGY = 'vote3';
    const ANSWER_DELAY = 1500;

    const TYPE_MAP = {
        '单选题': '0', '多选题': '1', '填空题': '2', '判断题': '3',
        '简答题': '4', '名词解释': '5', '论述题': '6', '计算题': '7'
    };

    let currentMode = GM_getValue('aa_mode', 'ai');  // 'ai' | 'random'
    let apiAvailable = false;
    let failCount = 0;
    let isProcessing = false;
    function getApiKey() { return GM_getValue('deepseek_api_key', ''); }

    function log(msg, type) {
        type = type || 'info';
        const colors = { info: '#409eff', success: '#67c23a', error: '#f56c6c', warn: '#e6a23c' };
        console.log('%c[AutoAnswer] ' + msg, 'color:' + (colors[type] || '#333') + ';font-weight:bold;');
    }

    // ==================== 面板更新 ====================
    function getTopDoc() {
        try { return window.top ? window.top.document : document; } catch (e) { return document; }
    }

    function setStatus(text, color) {
        try { var el = getTopDoc().getElementById('aa-status'); if (el) { el.textContent = text; el.style.color = color; } } catch (e) {}
    }

    function setModeDisplay(mode) {
        try {
            var el = getTopDoc().getElementById('aa-mode');
            if (el) { el.textContent = mode === 'ai' ? '🤖 AI模式' : '🎲 随机模式'; }
        } catch (e) {}
        updateToggleBtn(mode);
    }

    function setApiStatus(ok) {
        try {
            var el = getTopDoc().getElementById('aa-api-status');
            if (el) { el.textContent = ok ? '✅ 可用' : '❌ 不可用'; el.style.color = ok ? '#67c23a' : '#e6a23c'; }
        } catch (e) {}
    }

    function updateToggleBtn(mode) {
        try {
            var btn = getTopDoc().getElementById('aa-toggle-mode');
            if (!btn) return;
            if (mode === 'ai') {
                btn.textContent = '🔀 切换随机模式';
                btn.style.background = 'linear-gradient(135deg,#ecf5ff,#d9ecff)';
                btn.style.color = '#409eff';
                btn.style.borderColor = '#409eff';
            } else {
                btn.textContent = '🔀 切换AI模式';
                btn.style.background = 'linear-gradient(135deg,#fdf6ec,#f5dab1)';
                btn.style.color = '#b88230';
                btn.style.borderColor = '#e6a23c';
            }
        } catch (e) {}
    }

    // ==================== API 可用性检测 ====================
    async function checkApiStatus() {
        var key = getApiKey();
        if (!key || !key.trim()) { apiAvailable = false; setApiStatus(false); return false; }
        return new Promise(function (resolve) {
            GM_xmlhttpRequest({
                method: 'POST',
                url: 'https://api.deepseek.com/chat/completions',
                data: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'Hi' }], max_tokens: 5 }),
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key.trim() },
                timeout: 15000,
                onload: function (res) {
                    try {
                        var d = JSON.parse(res.responseText);
                        apiAvailable = !!(d.choices && d.choices[0]);
                    } catch (e) { apiAvailable = false; }
                    setApiStatus(apiAvailable);
                    resolve(apiAvailable);
                },
                ontimeout: function () { apiAvailable = false; setApiStatus(false); resolve(false); },
                onerror: function () { apiAvailable = false; setApiStatus(false); resolve(false); }
            });
        });
    }

    // ==================== 题目提取 ====================
    function extractQuestion(topicEl) {
        try {
            var titleEl = topicEl.querySelector('.tkTopic_title');
            var typeText = titleEl ? titleEl.textContent.trim() : '';
            var questionType = TYPE_MAP[typeText] || '0';
            var itemTitleEl = topicEl.querySelector('.tkItem_title');
            var questionText = itemTitleEl ? itemTitleEl.textContent.trim() : '';
            var options = [];
            topicEl.querySelectorAll('.tkItem_ul li').forEach(function (li) {
                var label = li.querySelector('label');
                if (label) options.push(label.textContent.replace(/^\s*[A-Z][、.．]\s*/, '').trim());
            });
            return { question: questionText, options: options, type: questionType, typeText: typeText, optCount: options.length };
        } catch (e) { log('提取失败: ' + e.message, 'error'); return null; }
    }

    // ==================== API 答题 ====================
    function callAPI(prompt, temperature, model) {
        model = model || 'deepseek-v4-pro';
        temperature = (temperature !== undefined) ? temperature : 0;
        return new Promise(function (resolve) {
            GM_xmlhttpRequest({
                method: 'POST',
                url: 'https://api.deepseek.com/chat/completions',
                data: JSON.stringify({
                    model: model,
                    messages: [
                        { role: 'system', content: '你是一名学术专家，精通各学科知识。请认真审题、深入思考后再作答，确保答案准确无误。' },
                        { role: 'user', content: prompt }
                    ],
                    thinking: (model === 'deepseek-v4-pro') ? { type: 'enabled' } : undefined,
                    temperature: temperature
                }),
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getApiKey() },
                timeout: 30000,
                onload: function (res) {
                    try {
                        var d = JSON.parse(res.responseText);
                        if (d.choices && d.choices[0]) { failCount = 0; resolve(d.choices[0].message.content.trim()); }
                        else { failCount++; resolve(null); }
                    } catch (e) { failCount++; resolve(null); }
                },
                ontimeout: function () { failCount++; resolve(null); },
                onerror: function () { failCount++; resolve(null); }
            });
        });
    }

    function buildPrompt(qd, wrongAnswers) {
        var hint = '';
        if (wrongAnswers && wrongAnswers.length > 0) {
            hint = '\n【紧急提示】上一轮的答案「' + wrongAnswers.join('、') + '」是错误的！请排除这些错误答案，重新选择正确答案。';
        }
        if (qd.type === '0') {
            var s = ''; for (var i = 0; i < qd.options.length; i++) s += String.fromCharCode(65 + i) + '.' + qd.options[i] + '  ';
            return '请回答以下单选题，只输出正确选项的字母（如A），不要输出任何解释。\n题目：' + qd.question + '\n选项：' + s + hint;
        }
        if (qd.type === '1') {
            var s = ''; for (var i = 0; i < qd.options.length; i++) s += String.fromCharCode(65 + i) + '.' + qd.options[i] + '  ';
            return '请回答以下多选题，只输出正确选项的字母（如ABD），不要输出任何解释。\n题目：' + qd.question + '\n选项：' + s + hint;
        }
        if (qd.type === '3') return '请判断以下说法是否正确，只输出"正确"或"错误"两个字，不要输出任何解释。\n题目：' + qd.question + hint;
        var s = '请回答以下问题，只需给出答案，不需要解释。\n题目：' + qd.question;
        if (qd.options.length > 0) s += '\n选项：' + qd.options.join(' | ');
        return s + hint;
    }

    function tallyResults(results, qd) {
        var valid = results.filter(function (r) { return r !== null && r !== ''; });
        if (valid.length === 0) return null;
        var map = {};
        for (var i = 0; i < valid.length; i++) {
            var ans = valid[i];
            if ((qd.type === '0' || qd.type === '1') && qd.options.length > 0) ans = ans.replace(/[^A-Za-z]/g, '').toUpperCase() || ans;
            map[ans] = (map[ans] || 0) + 1;
        }
        var entries = Object.entries(map).sort(function (a, b) { return b[1] - a[1]; });
        log('投票: ' + JSON.stringify(map) + ' => ' + entries[0][0], 'info');
        return entries[0][0];
    }

    function parseAnswer(raw, qd) {
        if (!raw) return null;
        raw = raw.trim();
        if (qd.type === '0' || qd.type === '1') {
            var letters = raw.replace(/[^A-Za-z]/g, '').toUpperCase().split('').filter(function (c) { return c.charCodeAt(0) - 65 < qd.options.length; });
            if (letters.length > 0) return letters;
        }
        if (qd.type === '3') {
            if (/正确|是|对|√|True|true|T|ri/i.test(raw)) return { isTrue: true };
            if (/错误|否|错|×|False|false|F|wr/i.test(raw)) return { isTrue: false };
        }
        return raw;
    }

    async function getAIAnswer(qd, wrongAnswers) {
        var prompt = buildPrompt(qd, wrongAnswers);
        if (STRATEGY === 'single') { var r = await callAPI(prompt, 0); return parseAnswer(r, qd); }
        var n = STRATEGY === 'vote5' ? 5 : 3, calls = [];
        for (var i = 0; i < n; i++) calls.push(callAPI(prompt, 0.2));
        var results = await Promise.all(calls);
        return parseAnswer(tallyResults(results, qd), qd);
    }

    function clickAnswer(answer, topicEl) {
        var radios = topicEl.querySelectorAll('.tkItem_ul input[type="radio"]');
        // 先取消所有选中
        for (var r = 0; r < radios.length; r++) { radios[r].checked = false; }
        if (!answer) return false;
        if (typeof answer.isTrue !== 'undefined') {
            var liEls = topicEl.querySelectorAll('.tkItem_ul li');
            for (var i = 0; i < liEls.length; i++) {
                var t = liEls[i].textContent.trim();
                var optTrue = /对|是|True|true|√|T/i.test(t);
                var optFalse = /错|否|False|false|×|F/i.test(t);
                if ((answer.isTrue && optTrue) || (!answer.isTrue && optFalse)) {
                    var r2 = liEls[i].querySelector('input[type="radio"]');
                    if (r2) { r2.checked = true; r2.dispatchEvent(new Event('change', { bubbles: true })); r2.click(); return true; }
                }
            }
        } else if (Array.isArray(answer)) {
            for (var i = 0; i < answer.length; i++) {
                var idx = answer[i].charCodeAt(0) - 65;
                if (idx >= 0 && idx < radios.length) {
                    radios[idx].checked = true;
                    radios[idx].dispatchEvent(new Event('change', { bubbles: true }));
                    radios[idx].click();
                }
            }
            return true;
        }
        return false;
    }

    // ==================== 随机模式 ====================
    // 判断题直接用 radio 切换
    function randomToggleJudge(topicEl) {
        var radios = topicEl.querySelectorAll('.tkItem_ul input[type="radio"]');
        for (var i = 0; i < radios.length; i++) {
            if (!radios[i].checked) {
                radios[i].checked = true;
                radios[i].dispatchEvent(new Event('change', { bubbles: true }));
                radios[i].click();
                return;
            }
        }
    }

    // 生成所有选项索引组合（非空子集），按大小排序
    function getAllCombinations(n) {
        var result = [];
        // 生成 1 到 2^n-1，每个bit代表一个选项
        for (var mask = 1; mask < (1 << n); mask++) {
            var combo = [];
            for (var i = 0; i < n; i++) {
                if (mask & (1 << i)) combo.push(i);
            }
            result.push(combo);
        }
        // 按组合大小排序（先试单个，再试两个...），同大小随机打乱
        result.sort(function (a, b) {
            if (a.length !== b.length) return a.length - b.length;
            return Math.random() - 0.5;
        });
        return result;
    }

    function clickCombo(indices, topicEl) {
        var radios = topicEl.querySelectorAll('.tkItem_ul input[type="radio"]');
        // 先取消所有
        for (var r = 0; r < radios.length; r++) { radios[r].checked = false; }
        for (var i = 0; i < indices.length; i++) {
            var idx = indices[i];
            if (idx < radios.length) {
                radios[idx].checked = true;
                radios[idx].dispatchEvent(new Event('change', { bubbles: true }));
                radios[idx].click();
            }
        }
    }

    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

    async function processQuestion(topicEl) {
        if (isProcessing) return;
        var key = getApiKey();
        var mode = GM_getValue('aa_mode', 'ai');  // 每次动态读取，确保面板切换即时生效
        // 如果AI模式但API不可用或无Key，自动切随机
        if (mode === 'ai' && (!key || !key.trim() || !apiAvailable)) {
            mode = 'random';
            log('API不可用，切换为随机模式', 'warn');
        }

        isProcessing = true;
        setStatus(mode === 'ai' ? '● AI答题中' : '● 随机答题中', '#409eff');

        try {
            var qd = extractQuestion(topicEl);
            if (!qd || !qd.question) { isProcessing = false; setStatus('● 监听中', '#67c23a'); return; }
            log('[' + (mode === 'ai' ? 'AI' : '随机') + '][' + qd.typeText + ']: ' + qd.question.substring(0, 30) + '...', 'info');

            var wrongAnswers = [];
            var maxRetry = 20;
            var correct = false;

            // 随机模式：预生成组合列表
            var combos = null;
            var comboIdx = 0;
            if (mode === 'random') {
                var n = qd.optCount;
                if (qd.type === '3') n = 2;   // 判断
                else if (qd.type === '0') n = qd.optCount;  // 单选
                // 单选+判断 每个选项就是一个组合
                if (qd.type === '3' || qd.type === '0') {
                    combos = [];
                    for (var ci = 0; ci < n; ci++) combos.push([ci]);
                    // 随机打乱
                    combos.sort(function () { return Math.random() - 0.5; });
                } else {
                    combos = getAllCombinations(n);
                }
            }

            for (var retry = 0; retry < maxRetry && !correct; retry++) {
                if (retry > 0) setStatus(mode === 'ai' ? '● AI重试(' + retry + ')' : '● 随机重试(' + retry + ')', '#e6a23c');

                // 选择答案
                if (mode === 'ai') {
                    // 判断题：答错直接取反
                    if (qd.type === '3' && wrongAnswers.length > 0) {
                        randomToggleJudge(topicEl);
                    } else {
                        var answer = await getAIAnswer(qd, wrongAnswers);
                        if (!answer) { log('AI未获取答案', 'error'); break; }
                        if (!clickAnswer(answer, topicEl)) { log('点击失败', 'error'); break; }
                    }
                } else {
                    // 随机模式
                    if (qd.type === '3' && retry > 0) {
                        // 判断：直接取反
                        randomToggleJudge(topicEl);
                    } else if (combos && comboIdx < combos.length) {
                        clickCombo(combos[comboIdx], topicEl);
                        comboIdx++;
                        log('随机尝试 #' + retry + ': indices=' + JSON.stringify(combos[comboIdx - 1]), 'info');
                    } else {
                        log('随机模式已穷尽所有组合', 'error'); break;
                    }
                }

                await sleep(500);
                var sb = document.getElementById('videoquiz-submit');
                if (sb && sb.style.display !== 'none') sb.click();

                // 等待结果
                await sleep(1200);

                // 检查答对
                var successEl = document.getElementById('InteractiveQuizTip');
                if (successEl && successEl.offsetParent !== null) {
                    log('回答正确!', 'success');
                    correct = true;
                    setStatus('● 监听中', '#67c23a');
                    await sleep(500);
                    var cb = document.getElementById('videoquiz-continue');
                    if (cb) cb.click();
                    break;
                }

                // 检查答错
                var failEl = document.getElementById('spanNotBackPoint');
                if (failEl && failEl.offsetParent !== null) {
                    log('答案错误，重试...', 'warn');
                    if (mode === 'ai') {
                        var curAns = '';
                        if (qd.type === '3') {
                            var rs = topicEl.querySelectorAll('.tkItem_ul input[type="radio"]');
                            for (var ki = 0; ki < rs.length; ki++) {
                                if (rs[ki].checked) { var lt = (rs[ki].closest('label') || {}).textContent || ''; curAns = /对|是|True|true|[√]|T/.test(lt) ? '正确' : '错误'; break; }
                            }
                        }
                        if (curAns) wrongAnswers.push(curAns);
                    }
                    continue;
                }

                // 再等一下
                await sleep(500);
                successEl = document.getElementById('InteractiveQuizTip');
                failEl = document.getElementById('spanNotBackPoint');
                if (successEl && successEl.offsetParent !== null) {
                    log('回答正确!', 'success');
                    correct = true;
                    setStatus('● 监听中', '#67c23a');
                    await sleep(500);
                    var cb2 = document.getElementById('videoquiz-continue');
                    if (cb2) cb2.click();
                    break;
                }
                if (failEl && failEl.offsetParent !== null) continue;
                // 无明确结果，假定正确
                log('无明确结果，假定正确', 'info');
                correct = true;
                setStatus('● 监听中', '#67c23a');
                await sleep(500);
                var cb3 = document.getElementById('videoquiz-continue');
                if (cb3) cb3.click();
                break;
            }

            if (!correct) {
                log('超过最大重试', 'error');
                setStatus('● 监听中', '#67c23a');
                var cb4 = document.getElementById('videoquiz-continue');
                if (cb4) cb4.click();
            }
        } catch (e) { log('异常: ' + e, 'error'); setStatus('● 监听中', '#67c23a'); }
        setTimeout(function () { isProcessing = false; }, ANSWER_DELAY);
    }

    // ==================== DOM 监听 ====================
    function setupObserver() {
        if (window._aaObserverSetup) return;
        window._aaObserverSetup = true;
        log('启动监听...', 'info');
        var existing = document.querySelector('.tkTopic');
        if (existing && !isProcessing) { log('已有题目', 'info'); processQuestion(existing); }
        var observer = new MutationObserver(function (mutations) {
            for (var i = 0; i < mutations.length; i++) {
                for (var j = 0; j < mutations[i].addedNodes.length; j++) {
                    var node = mutations[i].addedNodes[j];
                    if (node.nodeType !== 1) continue;
                    if (node.classList && node.classList.contains('tkTopic')) { log('插入tkTopic', 'info'); setTimeout(function () { processQuestion(node); }, 300); return; }
                    if (node.querySelectorAll) { var els = node.querySelectorAll('.tkTopic'); if (els.length > 0) { log('包含tkTopic', 'info'); setTimeout(function () { processQuestion(els[0]); }, 300); return; } }
                }
                if (mutations[i].type === 'attributes' && mutations[i].target.classList && mutations[i].target.classList.contains('tkTopic')) {
                    var el = mutations[i].target;
                    if (el.offsetParent !== null && !isProcessing) { log('tkTopic可见', 'info'); setTimeout(function () { processQuestion(el); }, 300); return; }
                }
            }
        });
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
        setInterval(function () {
            if (isProcessing) return;
            var el = document.querySelector('.tkTopic');
            if (el && el.offsetParent !== null && !isProcessing) { processQuestion(el); }
        }, 3000);
        log('监听已启动', 'success');
    }

    // ==================== 控制面板 ====================
    function createPanel() {
        try { if (window.self !== window.top) return; } catch (e) { return; }
        if (document.getElementById('aa-panel')) return;
        var panel = document.createElement('div');
        panel.id = 'aa-panel';
        panel.innerHTML =
            '<div id="aa-panel-main" style="position:fixed;right:10px;bottom:80px;z-index:99998;' +
            'background:linear-gradient(135deg,#fff,#f8f9fc);' +
            'border-radius:12px;padding:12px 16px;' +
            'box-shadow:0 4px 16px rgba(0,0,0,0.12);font-size:13px;' +
            'font-family:Arial,sans-serif;width:200px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;' +
            'margin-bottom:6px;border-bottom:1px solid #eee;padding-bottom:5px;">' +
            '<span style="font-weight:700;color:#409eff;font-size:13px;">🤖 AI 弹题助手</span>' +
            '<span id="aa-collapse-btn" style="cursor:pointer;color:#909399;font-size:16px;' +
            'line-height:1;padding:0 2px;user-select:none;" title="收起面板">−</span></div>' +
            '<div id="aa-panel-body">' +
            '<div style="display:flex;flex-direction:column;gap:3px;margin-bottom:6px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">' +
            '<span style="color:#909399;">状态</span>' +
            '<span id="aa-status" style="color:#67c23a;font-weight:500;">● 监听中</span></div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">' +
            '<span style="color:#909399;">模式</span>' +
            '<span id="aa-mode" style="color:#606266;font-weight:500;">🤖 AI模式</span></div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">' +
            '<span style="color:#909399;">API</span>' +
            '<span id="aa-api-status" style="color:#909399;font-weight:500;">检测中...</span></div>' +
            '</div>' +
            '<button id="aa-toggle-mode" style="margin-top:6px;width:100%;' +
            'padding:6px 12px;border:1px solid #409eff;border-radius:8px;' +
            'background:linear-gradient(135deg,#ecf5ff,#d9ecff);color:#409eff;' +
            'cursor:pointer;font-size:12px;font-weight:600;">🔀 切换随机模式</button>' +
            '<button id="aa-setkey" style="margin-top:4px;width:100%;' +
            'padding:6px 12px;border:1px solid #e6a23c;border-radius:8px;' +
            'background:linear-gradient(135deg,#fdf6ec,#f5dab1);color:#b88230;' +
            'cursor:pointer;font-size:12px;font-weight:600;">🔑 设置API Key</button>' +
            '</div></div>' +
            // 收起后的迷你按钮
            '<div id="aa-panel-mini" style="position:fixed;right:10px;bottom:80px;z-index:99998;' +
            'display:none;width:36px;height:36px;border-radius:50%;' +
            'background:linear-gradient(135deg,#409eff,#337ecc);' +
            'box-shadow:0 4px 14px rgba(64,158,255,0.4);' +
            'cursor:pointer;font-size:16px;line-height:36px;text-align:center;' +
            'user-select:none;" title="展开面板">🤖</div>';
        document.body.appendChild(panel);

        // 折叠/展开
        var mainEl = document.getElementById('aa-panel-main');
        var miniEl = document.getElementById('aa-panel-mini');
        document.getElementById('aa-collapse-btn').addEventListener('click', function () {
            mainEl.style.display = 'none';
            miniEl.style.display = 'block';
        });
        miniEl.addEventListener('click', function () {
            miniEl.style.display = 'none';
            mainEl.style.display = 'block';
        });

        // 模式切换
        document.getElementById('aa-toggle-mode').addEventListener('click', function () {
            if (currentMode === 'ai') {
                currentMode = 'random';
                GM_setValue('aa_mode', 'random');
                setModeDisplay('random');
                log('切换到随机模式', 'info');
            } else {
                // 切换到AI模式前检查API
                if (!apiAvailable || !getApiKey() || !getApiKey().trim()) {
                    alert('⚠ 无法切换到AI模式\n\nAPI不可用或未配置Key，请先设置有效的API Key。');
                    return;
                }
                currentMode = 'ai';
                GM_setValue('aa_mode', 'ai');
                setModeDisplay('ai');
                log('切换到AI模式', 'info');
            }
        });

        // 设置Key
        document.getElementById('aa-setkey').addEventListener('click', async function () {
            var key = prompt('请输入 DeepSeek API Key（https://platform.deepseek.com/api_keys）：\n\n格式：sk-xxx', getApiKey());
            if (key && key.trim()) {
                GM_setValue('deepseek_api_key', key.trim());
                log('API Key 已保存，重新检测...', 'success');
                var ok = await checkApiStatus();
                if (ok) {
                    // API可用，如果当前是随机模式询问是否切换
                    if (currentMode === 'random' && confirm('✅ API验证通过！\n\n当前为随机模式，是否切换到AI模式？')) {
                        currentMode = 'ai';
                        GM_setValue('aa_mode', 'ai');
                        setModeDisplay('ai');
                    }
                }
            }
        });

        // 初始显示
        setModeDisplay(currentMode);
        if (!getApiKey() || !getApiKey().trim()) {
            setStatus('⚠ 未配置Key', '#e6a23c');
            setApiStatus(false);
            if (currentMode === 'ai') {
                currentMode = 'random';
                GM_setValue('aa_mode', 'random');
                setModeDisplay('random');
            }
        }
    }

    async function init() {
        log('脚本初始化...', 'info');

        if (document.body) { setupObserver(); createPanel(); }
        else document.addEventListener('DOMContentLoaded', function () { setupObserver(); createPanel(); });

        // 检测API可用性
        if (getApiKey() && getApiKey().trim()) {
            await checkApiStatus();
            if (apiAvailable) {
                log('API可用', 'success');
                if (GM_getValue('aa_mode', 'ai') === 'random') log('当前为随机模式，可按按钮切换AI', 'info');
            } else {
                log('API不可用，使用随机模式', 'warn');
                if (GM_getValue('aa_mode', 'ai') === 'ai') {
                    currentMode = 'random';
                    GM_setValue('aa_mode', 'random');
                    setModeDisplay('random');
                }
            }
        } else {
            setApiStatus(false);
            if (GM_getValue('aa_mode', 'ai') === 'ai') {
                currentMode = 'random';
                GM_setValue('aa_mode', 'random');
                setModeDisplay('random');
            }
            log('未配置Key，使用随机模式', 'warn');
            // 弹窗提示
            setTimeout(function () {
                var key = prompt('🤖 AI弹题助手\n\n未配置 DeepSeek API Key\n输入Key可使用AI答题，取消则使用随机模式\n\n获取地址：https://platform.deepseek.com/api_keys', '');
                if (key && key.trim()) {
                    GM_setValue('deepseek_api_key', key.trim());
                    log('Key已保存', 'success');
                    checkApiStatus();
                }
            }, 800);
        }

        log('就绪 [' + (currentMode === 'ai' ? 'AI模式' : '随机模式') + ']', 'success');
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
