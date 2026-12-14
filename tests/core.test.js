import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as C from '../web/core.js';

test('100 pause/resume cycles add no drift', () => {
    const s = C.defaults();
    let now = 1_000_000;
    C.start(s, 'work', 25, now);
    for (let i = 0; i < 100; i++) {
        now += 1234; C.toggle(s, now);
        now += 9999; C.toggle(s, now);
    }
    assert.equal(C.remaining(s, now), 25 * 60000 - 100 * 1234);
});

test('next phase starts at the exact end time when the wake-up is slightly late', () => {
    const s = C.defaults();
    C.start(s, 'work', 1, 0);
    assert.equal(C.tick(s, 59999), null);
    assert.equal(C.tick(s, 60300), 'break');
    assert.equal(s.endAt, 60000 + 5 * 60000);
    assert.equal(s.sessions, 1);
});

test('after sleep the next phase starts now; after over an hour it closes quietly', () => {
    const s = C.defaults();
    C.start(s, 'work', 1, 0);
    assert.equal(C.tick(s, 600000), 'break');
    assert.equal(s.endAt, 900000);
    assert.equal(C.tick(s, 900000 + 2 * 3600000), 'expired');
    assert.equal(s.mode, 'idle');
});

test('clock and wake-up delay change together', () => {
    const s = C.defaults();
    C.start(s, 'work', 1, 0);
    assert.equal(C.clock(C.remaining(s, 1)), '01:00');
    assert.equal(C.nextDelay(s, 400), 600);
    assert.equal(C.clock(C.remaining(s, 1000)), '00:59');
});

test('adjust, presets and input limits', () => {
    const s = C.defaults();
    C.start(s, 'work', 1, 0);
    C.addMinutes(s, -5, 0);
    assert.equal(C.remaining(s, 0), 60000);
    C.addMinutes(s, 5, 0);
    assert.equal(s.totalMs, 6 * 60000);
    C.savePreset(s, 'workPresets', 42);
    C.deletePreset(s, 'workPresets', 25);
    assert.deepEqual(s.workPresets, [30, 42]);
    assert.equal(C.parseMinutes('0,5'), 0.5);
    assert.equal(C.parseMinutes('abc'), null);
    assert.equal(C.parseMinutes('601'), null);
});

test('loads version 1 state and rejects junk', () => {
    const s = C.load(JSON.stringify({mode: 'work', running: false, left: 90, total: 120, workPresets: [25, 'x', -1]}));
    assert.equal(s.leftMs, 90000);
    assert.equal(s.totalMs, 120000);
    assert.deepEqual(s.workPresets, [25]);
    assert.equal(C.load('{bad').mode, 'idle');
    assert.equal(C.load('null').mode, 'idle');
});

test('GNOME extension ships the same core and link code', () => {
    const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
    for (const f of ['core.js', 'link.js']) assert.equal(read(`../gnome/stint@daelus.co.ke/${f}`), read(`../web/${f}`));
});
