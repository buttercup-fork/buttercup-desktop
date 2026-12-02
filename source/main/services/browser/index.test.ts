import { jest } from "@jest/globals";
import http from "node:http";
import net from "node:net";

// Browser access listens on every loopback address (B-848). If another program already holds one
// of them, browsers that resolve "localhost" to that address would talk to that program instead.

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address() as net.AddressInfo;
            server.close(() => resolve(port));
        });
    });
}

function canListen(port: number, host: string): Promise<boolean> {
    return new Promise((resolve) => {
        const server = net.createServer();
        server.once("error", () => resolve(false));
        server.listen(port, host, () => server.close(() => resolve(true)));
    });
}

// Set in beforeAll, before the module (and so these factories) loads
let port = 0;
let ipv6 = false;
// The addresses start() binds; each test sets them
const mockAddresses: Array<string> = [];

jest.unstable_mockModule("../../symbols", () => ({ BROWSER_API_HOST_PORT: port }));
jest.unstable_mockModule("./network", () => ({ LOOPBACK_ADDRESSES: mockAddresses }));
jest.unstable_mockModule("../config", () => ({ getConfigValue: async () => ({}) }));
jest.unstable_mockModule("../../library/log", () => ({ logInfo: jest.fn(), logErr: jest.fn() }));
jest.unstable_mockModule("./api", () => ({
    buildApplication: () => ({
        listen: (p: number, host: string) => http.createServer().listen(p, host)
    })
}));

let browser: typeof import("./index");

beforeAll(async () => {
    port = await freePort();
    ipv6 = await canListen(port, "::1");
    browser = await import("./index");
});

afterEach(async () => {
    await browser.stop();
});

describe("start, with IPv6 loopback", () => {
    test("listens on both loopback addresses", async () => {
        if (!ipv6) return console.warn("No IPv6 loopback on this computer: skipped");
        mockAddresses.splice(0, Infinity, "127.0.0.1", "::1");
        await browser.start();
        expect(await canListen(port, "127.0.0.1")).toBe(false);
        expect(await canListen(port, "::1")).toBe(false);
        await browser.stop();
        expect(await canListen(port, "127.0.0.1")).toBe(true);
        expect(await canListen(port, "::1")).toBe(true);
    });

    test("refuses to start when another program holds the IPv6 loopback port", async () => {
        if (!ipv6) return console.warn("No IPv6 loopback on this computer: skipped");
        mockAddresses.splice(0, Infinity, "127.0.0.1", "::1");
        const squatter = net.createServer();
        await new Promise<void>((resolve) => squatter.listen(port, "::1", () => resolve()));
        try {
            await expect(browser.start()).rejects.toMatchObject({ code: "EADDRINUSE" });
            // Nothing is left listening: the IPv4 port is free again
            expect(await canListen(port, "127.0.0.1")).toBe(true);
        } finally {
            await new Promise<void>((resolve) => squatter.close(() => resolve()));
        }
    });
});

describe("start, without that address", () => {
    test("still starts on IPv4 when the second address can't be used on this computer", async () => {
        // A documentation address is never assigned here: binding it fails like a missing IPv6
        mockAddresses.splice(0, Infinity, "127.0.0.1", "192.0.2.1");
        await browser.start();
        expect(await canListen(port, "127.0.0.1")).toBe(false);
    });
});
