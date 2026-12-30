import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../web/core.js';
import {Link, ask} from '../web/link.js';

// A stand-in relay that keeps one document, newest action wins.
function relay() {
    let doc = null;
    const open = (_url, on) => {
        let shut = false;
        const reply = m => queueMicrotask(() => { if (!shut) on.message(JSON.stringify(m)); });
        queueMicrotask(() => on.open());
        return {
            close: () => { shut = true; },
            send: text => {
                const m = JSON.parse(text);
                if (m.type === 'hello') return reply({type: 'hello', now: Date.now(), t0: m.t0, doc});
                if (doc && m.at <= doc.at) return reply({type: 'doc', doc});
                doc = {at: m.at, state: m.state};
                reply({type: 'ok', at: doc.at});
            },
        };
    };
    return {open, doc: () => doc};
}

function device(open) {
    const d = {s: C.defaults()};
    d.link = new Link({open, state: () => d.s, applied: () => {}, status: () => {}});
    return d;
}
const settle = () => new Promise(r => setTimeout(r, 20));

test('actions taken before linking never overwrite the room', async t => {
    const {open, doc} = relay();
    const host = device(open), joiner = device(open);
    t.after(() => { host.link.stop(); joiner.link.stop(); });
    host.link.join('a'.repeat(32));
    await settle();
    C.start(host.s, 'work', 25, Date.now());
    host.link.changed();
    await settle();

    await settle();
    C.start(joiner.s, 'work', 25, Date.now());
    joiner.link.changed();
    C.clear(joiner.s);
    joiner.link.changed();
    joiner.link.join('a'.repeat(32));
    await settle();

    assert.equal(joiner.s.mode, 'work');
    assert.equal(doc().state.mode, 'work');
});

test('pairing keeps asking until a connection gets through', async () => {
    let tries = 0, closed = 0;
    const open = (_url, on) => {
        const works = ++tries === 3;
        queueMicrotask(() => works ? on.open() : on.close());
        return {send: () => queueMicrotask(() => on.message('{"type":"pin","pin":"123456"}')), close: () => { closed += 1; }};
    };
    assert.equal((await ask(open, {type: 'offer'}, 'x', 5, 1000)).pin, '123456');
    assert.deepEqual([tries, closed], [3, 3]);
    await assert.rejects(ask((_u, on) => { queueMicrotask(on.close); return {close() {}}; }, {}, 'x', 5, 30), /offline/);
});

test('two changes in the same millisecond both count', async t => {
    const {open, doc} = relay(), d = device(open), now = Date.now();
    t.after(() => d.link.stop());
    d.link.join('b'.repeat(32));
    await settle();
    C.start(d.s, 'work', 25, now);
    d.link.changed(now);
    C.toggle(d.s, now);
    d.link.changed(now);
    await settle();
    assert.equal(doc().state.running, false);
    assert.equal(d.s.running, false);
});
