import { IncomingMessage, Server, ServerResponse } from "node:http";
import { Application } from "express";
import { BROWSER_API_HOST_PORT } from "../../symbols";
import { buildApplication } from "./api";
import { LOOPBACK_ADDRESSES } from "./network";
import { logInfo } from "../../library/log";
import { getConfigValue } from "../config";

type HTTPServer = Server<typeof IncomingMessage, typeof ServerResponse>;

let __app: Application | null = null,
    __server: HTTPServer | null = null,
    __otherServers: Array<HTTPServer> = [];

export async function start(): Promise<void> {
    if (__server) return;
    const apiClients = await getConfigValue("browserClients");
    logInfo(`Starting browser API (${Object.keys(apiClients).length} keys registered)`);
    const app = buildApplication();
    // Loopback only: the API must not be reachable from the network. Every loopback
    // address must be ours: if another program holds one (e.g. [::1] while we have
    // 127.0.0.1), a browser that resolves "localhost" to it would talk to that program
    // (B-848). An address this computer doesn't have (IPv6 switched off) is skipped.
    const servers = LOOPBACK_ADDRESSES.map((address) => app.listen(BROWSER_API_HOST_PORT, address));
    const results = await Promise.all(
        servers.map(
            (server) =>
                new Promise<NodeJS.ErrnoException | null>((resolve) => {
                    server.once("error", (err: NodeJS.ErrnoException) => {
                        server.removeAllListeners("listening");
                        resolve(err);
                    });
                    server.once("listening", () => {
                        server.removeAllListeners("error");
                        // Keep later errors from becoming uncaught exceptions
                        server.on("error", () => {});
                        resolve(null);
                    });
                })
        )
    );
    const missing = (err: NodeJS.ErrnoException | null) =>
        !!err && ["EADDRNOTAVAIL", "EAFNOSUPPORT"].includes(err.code ?? "");
    const failure = results.find((err, index) => err && !(index > 0 && missing(err)));
    if (failure) {
        // Without this, a bind failure (e.g. EADDRINUSE when another program already
        // holds the port) would leave the other addresses listening
        await Promise.all(
            servers.map(
                (server, index) =>
                    new Promise<void>((resolve) =>
                        results[index] ? resolve() : server.close(() => resolve())
                    )
            )
        );
        throw failure;
    }
    const [server, ...otherServers] = servers.filter((_, index) => !results[index]);
    __app = app;
    __server = server;
    __otherServers = otherServers;
}

export async function stop() {
    if (!__server) return;
    return new Promise<void>((resolve, reject) => {
        const server = __server;
        const otherServers = __otherServers;
        __server = null;
        __otherServers = [];
        __app = null;
        otherServers.forEach((other) => other.close());
        server.close((err) => {
            if (err) {
                return reject(err);
            }
            resolve();
        });
    });
}
