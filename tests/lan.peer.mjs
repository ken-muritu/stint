// A linked JS device for linux/test_lan.py: node tests/lan.peer.mjs <own address> <other address>
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import * as C from '../web/core.js';
import {Lan, PORT} from '../web/lan.js';
const [, , mine, other] = process.argv, sock = dgram.createSocket('udp4'), s = C.defaults();
const lan = new Lan({name: 'JS', random: n => crypto.randomBytes(n).toString('hex'), state: () => s, applied: () => say(), changed: () => say(), send: (t, to) => sock.send(t, PORT, to ?? other)});
const say = () => console.log(JSON.stringify({key: lan.key, pair: lan.pair && {phase: lan.pair.phase, digits: lan.pair.digits}, mode: s.mode, running: s.running, left: C.remaining(s, Date.now()), near: [...lan.near.keys()]}));
sock.on('message', (b, who) => lan.receive(b.toString(), who.address));
sock.bind(PORT, mine, () => { lan.look(true); setInterval(() => lan.tick(), 200); });
process.stdin.on('data', d => { for (const c of d.toString().trim().split('\n')) { if (c === 'yes') lan.confirm(); else if (c === 'ask') lan.ask([...lan.near.keys()][0]); else if (c === 'toggle') { C.toggle(s, Date.now()); lan.changed(); } } say(); });
