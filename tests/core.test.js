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
    assert.deepEqual(s.workPresets, [15, 25, 45, 60, 90], 'five at most');
    C.deletePreset(s, 'workPresets', 25);
    C.savePreset(s, 'workPresets', 42);
    assert.deepEqual(s.workPresets, [15, 42, 45, 60, 90]);
    assert.equal(C.parseMinutes('0,5'), 0.5);
    assert.equal(C.parseMinutes('abc'), null);
    assert.equal(C.parseMinutes('601'), null);
});

test('only finished work blocks count, per day', () => {
    const s = C.defaults(), t = new Date(2027, 0, 5, 12).getTime();
    C.start(s, 'work', 1, t);
    C.skip(s, t);
    assert.equal(C.today(s, t), 0);
    C.start(s, 'work', 1, t);
    C.tick(s, t + 60000);
    assert.equal(C.today(s, t), 1);
    assert.equal(C.today(s, t + 86400000), 0);
});

test('minus and plus pick a length when idle, a minute when running', () => {
    const s = C.defaults();
    C.nudge(s, 1, 0);
    assert.equal(s.workMin, 30);
    C.nudge(s, -1, 0);
    assert.equal(s.workMin, 25);
    C.start(s, 'work', 25, 0);
    C.nudge(s, 1, 0);
    assert.equal(C.remaining(s, 0), 26 * 60000);
});

test('old default lengths move to the new ones, chosen ones stay', () => {
    assert.equal(C.load('{"workPresets":[25,30],"breakPresets":[5,10]}').workPresets.length, 5);
    assert.deepEqual(C.load('{"workPresets":[25,40],"breakPresets":[5,10]}').workPresets, [25, 40]);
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
