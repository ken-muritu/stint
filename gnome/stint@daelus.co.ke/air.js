// The UDP socket lan.js needs, on GIO.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {PORT} from './lan.js';

const any = host => new Gio.InetSocketAddress({address: Gio.InetAddress.new_from_string(host), port: PORT});

export class Air {
    constructor(heard) { this._heard = heard; }

    open() {
        if (this._socket) return;
        try {
            const socket = Gio.Socket.new(Gio.SocketFamily.IPV4, Gio.SocketType.DATAGRAM, Gio.SocketProtocol.UDP);
            socket.set_blocking(false);
            socket.set_broadcast(true);
            socket.bind(any('0.0.0.0'), true);
            this._socket = socket;
            this._source = socket.create_source(GLib.IOCondition.IN, null);
            this._source.set_callback(() => {
                try {
                    const [bytes, from] = socket.receive_bytes_from(5000, 0, null);
                    this._heard(new TextDecoder().decode(bytes.toArray()), from.get_address().to_string());
                } catch (_e) { /* nothing readable after all */ }
                return this._socket === socket ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
            });
            this._source.attach(null);
        } catch (_e) { this.close(); }           // tried again a second later
    }

    send(text, to) {
        try { this._socket?.send_to(any(to ?? '255.255.255.255'), new TextEncoder().encode(text), null); } catch (_e) { /* no network; the next repeat gets through */ }
    }

    close() {
        this._source?.destroy();
        this._source = null;
        const socket = this._socket;
        this._socket = null;
        try { socket?.close(); } catch (_e) { /* closed */ }
    }
}
