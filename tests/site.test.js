// 公開するファイルが、プロジェクトの制約（外部と通信しない、外部の資源を読み込まない）を
// 守っていることを、ファイルの内容から検査する。
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const list = (dir, extension) =>
  readdirSync(path.join(ROOT, dir))
    .filter((name) => name.endsWith(extension))
    .map((name) => `${dir}/${name}`);

/** GitHub Pages で公開するファイル。.github/workflows/deploy.yml がコピーする範囲と同じ。 */
const PUBLISHED = ['index.html', ...list('css', '.css'), ...list('js', '.js'), ...list('assets', '.svg')];
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

describe('公開ファイルの検査', () => {
  test('外部の URL を含まない', () => {
    for (const file of PUBLISHED) {
      const urls = (read(file).match(/(?:https?:)?\/\/[\w.-]+\.[a-z]{2,}[^\s"'<>)]*/gi) ?? []).filter(
        (url) => url !== SVG_NAMESPACE,
      );
      assert.deepEqual(urls, [], `${file} に外部の URL がある`);
    }
  });

  test('JavaScript から通信の API を呼ばない', () => {
    const networkApi = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b/;
    for (const file of list('js', '.js')) {
      assert.doesNotMatch(read(file), networkApi, `${file} が通信の API を使っている`);
    }
  });

  test('index.html は外部への通信を禁止する Content-Security-Policy を持つ', () => {
    const html = read('index.html');
    const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1] ?? '';
    for (const directive of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'", "connect-src 'none'"]) {
      assert.ok(policy.includes(directive), `CSP に ${directive} がない`);
    }
  });

  test('index.html にインラインのスクリプト、スタイル、イベント属性がない', () => {
    const html = read('index.html');
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, 'src のない script 要素がある');
    assert.doesNotMatch(html, /<style\b/i, 'style 要素がある');
    assert.doesNotMatch(html, /\sstyle\s*=/i, 'style 属性がある');
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'イベント属性がある');
  });

  test('index.html が参照するファイルがすべて存在し、公開範囲に含まれる', () => {
    const html = read('index.html');
    const references = [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(references.length >= 4);
    for (const reference of references) {
      assert.ok(existsSync(path.join(ROOT, reference)), `${reference} が存在しない`);
      assert.ok(PUBLISHED.includes(reference), `${reference} が公開範囲にない`);
    }
  });

  test('モジュール間の import 先がすべて存在する', () => {
    for (const file of list('js', '.js')) {
      for (const [, specifier] of read(file).matchAll(/from\s+'([^']+)'/g)) {
        assert.ok(specifier.startsWith('./'), `${file}: 相対パス以外の import（${specifier}）`);
        assert.ok(existsSync(path.join(ROOT, 'js', specifier)), `${file}: ${specifier} が存在しない`);
      }
    }
  });
});
