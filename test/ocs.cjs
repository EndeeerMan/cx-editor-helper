'use strict';

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const { resolve } = require('node:path');

// 仅用于回放已审阅的 OCS 5.9.0 片段。按行提取，再核对摘要，避免执行其他版本的代码。
const repo = resolve(__dirname, '../../ocsjs');
function source(path) {
    const lines = readFileSync(resolve(repo, 'packages', path), 'utf8').split(/\r?\n/);
    return (first, last) => lines.slice(first - 1, last).join('\n');
}

const worker = 'core/src/core/worker/';
const cx = source('scripts/src/projects/cx.ts');
const parts = [
    source(worker + 'utils.ts')(97, 320),
    source(worker + 'resolvers/completion.ts')(20, 64),
    source(worker + 'question.resolver.ts')(96, 108),
    cx(1198, 1215),
    cx(2804, 2804),
    cx(2882, 2895), // 只取 completion 分支中同步写入 DOM 的语句。
];
const expected = '482caf585419e2289ad0b496084e52fc8374c96198c7b207f1a2b9a0b106af45';
if (JSON.parse(readFileSync(resolve(repo, 'package.json'), 'utf8')).version !== '5.9.0' ||
    createHash('sha256').update(parts.join('\n')).digest('hex') !== expected) {
    throw new Error('本地 OCS 源码与已核对的 5.9.0 片段不符，已停止生成回放代码。');
}

const [utils, resolveCompletion, completion, format, select, write] = parts;
const chapterReplaySource = stripTypeScriptTypes(`(async function (root, raw) {
    ${utils.replace(/^export /gm, '')}
    ${resolveCompletion.replace(/^export /gm, '')}
    ${format}
    const ctx = {};
    const $qsa = (element, selector) => Array.from(element.querySelectorAll(selector));
    ${select}
    const resolver = { ${completion} };
    const infos = [{results: [{answer: raw}]}];
    const result = await resolver.completion(infos, options, (type, answer, option) => {
        if (type === 'completion' && answer.trim()) {
            ${write}
        }
    });
    return {finish: result.finish, answers: result.answers ?? [], count: options.length};
})`);

module.exports = { chapterReplaySource };
