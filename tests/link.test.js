import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../web/core.js';
import {Link} from '../web/link.js';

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
                if (!doc || m.at >= doc.at) doc = {at: m.at, state: m.state};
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
