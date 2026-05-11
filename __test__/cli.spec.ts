import { expect, test } from "bun:test";
import { type AnySerialPort, type CliDeps, createCli } from "../lib/cli.js";
import type { PortInfo, SerialPortOptions } from "../lib/index.js";
import { MockSerialPort } from "../lib/mock/MockSerialPort.js";

// ────────── helpers ──────────

const TWO_PORTS: PortInfo[] = [
	{ path: "/dev/ttyUSB0", portType: "UsbPort" },
	{ path: "/dev/ttyUSB1", portType: "UsbPort" },
];

function makeDeps(
	opts: { ports?: PortInfo[]; port?: AnySerialPort; isTTY?: boolean } = {},
) {
	const out: string[] = [];
	const err: string[] = [];
	let exitCode: number | null = null;

	const deps: CliDeps = {
		createPort: (_options: SerialPortOptions) =>
			opts.port ?? (new MockSerialPort(_options) as unknown as AnySerialPort),
		listPorts: async () => opts.ports ?? [],
		stdout: {
			write: (s) => {
				out.push(String(s));
				return true;
			},
		},
		stderr: {
			write: (s) => {
				err.push(String(s));
				return true;
			},
		},
		exit: (code) => {
			exitCode = code;
			throw new Error(`__exit__:${code}`);
		},
		isTTY: opts.isTTY ?? true,
	};

	async function run(...args: string[]): Promise<void> {
		const cli = createCli(deps);
		cli.exitOverride();
		try {
			await cli.parseAsync(["node", "tiny-serial", ...args]);
		} catch (e: unknown) {
			const err = e as { message?: string; code?: string };
			if (err?.message?.startsWith("__exit__:")) return;
			if (typeof err?.code === "string" && err.code.startsWith("commander."))
				return;
			throw e;
		}
	}

	return {
		run,
		stdout: () => out.join(""),
		stderr: () => err.join(""),
		exitCode: () => exitCode,
	};
}

function mockPort(
	opts: SerialPortOptions = { path: "/dev/ttyUSB0", baudRate: 9600 },
): MockSerialPort {
	return new MockSerialPort(opts);
}

// ────────── list ──────────

test("list --json: outputs JSON array of ports", async () => {
	const { run, stdout } = makeDeps({ ports: TWO_PORTS });
	await run("list", "--json");
	const parsed = JSON.parse(stdout());
	expect(parsed).toEqual(TWO_PORTS);
});

test("list: formats ports as human-readable columns", async () => {
	const { run, stdout } = makeDeps({ ports: TWO_PORTS });
	await run("list");
	expect(stdout()).toContain("/dev/ttyUSB0");
	expect(stdout()).toContain("/dev/ttyUSB1");
	expect(stdout()).toContain("UsbPort");
});

test("list: exits 1 and writes to stderr when no ports found", async () => {
	const { run, stderr, exitCode } = makeDeps({ ports: [] });
	await run("list");
	expect(stderr()).toContain("no ports found");
	expect(exitCode()).toBe(1);
});

// ────────── write (fire-and-forget) ──────────

test("write: sends message as buffer to port", async () => {
	const port = mockPort();
	const { run, exitCode } = makeDeps({
		port: port as unknown as AnySerialPort,
	});
	await run("write", "-p", "/dev/ttyUSB0", "-b", "9600", "hello");
	expect(port.getWrittenData()).toEqual(Buffer.from("hello"));
	expect(exitCode()).toBeNull();
});

test("write --hex: decodes hex string before sending", async () => {
	const port = mockPort();
	const { run } = makeDeps({ port: port as unknown as AnySerialPort });
	await run("write", "-p", "/dev/ttyUSB0", "-b", "9600", "--hex", "68656c6c6f");
	expect(port.getWrittenData()).toEqual(Buffer.from("hello"));
});

test("write: exits 1 with error message when no message and stdin is TTY", async () => {
	const { run, stderr, exitCode } = makeDeps({ isTTY: true });
	await run("write", "-p", "/dev/ttyUSB0", "-b", "9600");
	expect(stderr()).toContain("provide a message");
	expect(exitCode()).toBe(1);
});

// ────────── write (wait mode) ──────────

test("write --timeout: prints response line to stdout on reply", async () => {
	const port = mockPort();
	port.mockReply("AT", "OK\n", 10);
	const { run, stdout, exitCode } = makeDeps({
		port: port as unknown as AnySerialPort,
	});
	await run(
		"write",
		"-p",
		"/dev/ttyUSB0",
		"-b",
		"9600",
		"--timeout",
		"1000",
		"AT",
	);
	expect(stdout().trim()).toBe("OK");
	expect(exitCode()).toBeNull();
});

test("write --timeout: exits 1 and reports timeout when no reply", async () => {
	const port = mockPort();
	const { run, stderr, exitCode } = makeDeps({
		port: port as unknown as AnySerialPort,
	});
	await run(
		"write",
		"-p",
		"/dev/ttyUSB0",
		"-b",
		"9600",
		"--timeout",
		"80",
		"AT",
	);
	expect(stderr()).toContain("timeout");
	expect(stderr()).toContain("80ms");
	expect(exitCode()).toBe(1);
});

test("write --delimiter: waits for custom delimiter", async () => {
	const port = mockPort();
	port.mockReply("AT", "OK\r\n", 10);
	const { run, stdout, exitCode } = makeDeps({
		port: port as unknown as AnySerialPort,
	});
	await run(
		"write",
		"-p",
		"/dev/ttyUSB0",
		"-b",
		"9600",
		"--delimiter",
		"\r\n",
		"AT",
	);
	expect(stdout().trim()).toBe("OK");
	expect(exitCode()).toBeNull();
});
