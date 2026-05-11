import type { Readable } from "node:stream";
import { Command } from "commander";
import {
	type PortInfo,
	ReadlineParser,
	SerialPort,
	type SerialPortOptions,
} from ".";

export interface AnySerialPort extends Readable {
	readonly isOpen: boolean;
	open(): Promise<void>;
	close(): Promise<void>;
	write(data: Buffer | string): Promise<void>;
	drain(): Promise<void>;
}

export interface CliDeps {
	createPort(options: SerialPortOptions): AnySerialPort;
	listPorts(): Promise<PortInfo[]>;
	stdout: { write(data: string | Buffer): boolean | undefined };
	stderr: { write(data: string | Buffer): boolean | undefined };
	exit(code: number): void;
	isTTY: boolean;
}

export const defaultDeps: CliDeps = {
	createPort: (options) => new SerialPort(options) as unknown as AnySerialPort,
	listPorts: () => SerialPort.list(),
	stdout: process.stdout,
	stderr: process.stderr,
	exit: (code) => process.exit(code),
	get isTTY() {
		return process.stdin.isTTY ?? true;
	},
};

function buildPortOptions(opts: {
	port: string;
	baud: string;
	dataBits?: string;
	stopBits?: string;
	parity?: string;
	rtscts?: boolean;
	xon?: boolean;
	xoff?: boolean;
}): SerialPortOptions {
	return {
		path: opts.port,
		baudRate: parseInt(opts.baud, 10),
		...(opts.dataBits !== undefined
			? { dataBits: parseInt(opts.dataBits, 10) as 5 | 6 | 7 | 8 }
			: {}),
		...(opts.stopBits !== undefined
			? { stopBits: parseFloat(opts.stopBits) as 1 | 1.5 | 2 }
			: {}),
		...(opts.parity !== undefined
			? { parity: opts.parity as SerialPortOptions["parity"] }
			: {}),
		...(opts.rtscts !== undefined ? { rtscts: opts.rtscts } : {}),
		...(opts.xon !== undefined ? { xon: opts.xon } : {}),
		...(opts.xoff !== undefined ? { xoff: opts.xoff } : {}),
	};
}

function addPortOptions(cmd: Command): Command {
	return cmd
		.requiredOption("-p, --port <path>", "serial port path")
		.requiredOption("-b, --baud <rate>", "baud rate")
		.option("--data-bits <n>", "data bits: 5, 6, 7, or 8")
		.option("--stop-bits <n>", "stop bits: 1, 1.5, or 2")
		.option("--parity <type>", "parity: none, odd, even, mark, or space")
		.option("--rtscts", "enable RTS/CTS flow control")
		.option("--xon", "enable XON software flow control")
		.option("--xoff", "enable XOFF software flow control");
}

async function readStdin(): Promise<string> {
	return new Promise((resolve, reject) => {
		let data = "";
		process.stdin.setEncoding("utf8");
		process.stdin.on("data", (chunk: string) => {
			data += chunk;
		});
		process.stdin.on("end", () => resolve(data));
		process.stdin.on("error", reject);
	});
}

export function createCli(deps: CliDeps): Command {
	const prog = new Command();
	prog
		.name("tiny-serial")
		.description("list ports, write data, stream input")
		.version("2.0.0");

	// list
	prog
		.command("list")
		.description("list available serial ports")
		.option("--json", "output as JSON")
		.action(async (opts: { json?: boolean }) => {
			try {
				const ports = await deps.listPorts();
				if (opts.json) {
					deps.stdout.write(`${JSON.stringify(ports, null, 2)}\n`);
					return;
				}
				if (ports.length === 0) {
					deps.stderr.write("no ports found\n");
					deps.exit(1);
					return;
				}
				const maxLen = Math.max(...ports.map((p) => p.path.length));
				for (const port of ports) {
					deps.stdout.write(
						`  ${port.path.padEnd(maxLen + 2)}${port.portType}\n`,
					);
				}
			} catch (err) {
				deps.stderr.write(
					`error: ${err instanceof Error ? err.message : String(err)}\n`,
				);
				deps.exit(1);
			}
		});

	// write
	addPortOptions(
		prog
			.command("write")
			.description(
				"write to a port; add --timeout or --delimiter to wait for a response",
			)
			.argument("[message]", "data to write (reads stdin if omitted)")
			.option("--hex", 'treat message as hex string (e.g. "deadbeef")')
			.option(
				"--timeout <ms>",
				"wait up to <ms> for a response; exit 1 on timeout",
			)
			.option(
				"--delimiter <str>",
				"response line delimiter in wait mode (default: \\n)",
			)
			.option(
				"--wait <ms>",
				"delay between port open and first write (useful for Arduino DTR-reset)",
			),
	).action(
		async (
			message: string | undefined,
			opts: {
				port: string;
				baud: string;
				dataBits?: string;
				stopBits?: string;
				parity?: string;
				rtscts?: boolean;
				xon?: boolean;
				xoff?: boolean;
				hex?: boolean;
				timeout?: string;
				delimiter?: string;
				wait?: string;
			},
		) => {
			const waitMode =
				opts.timeout !== undefined || opts.delimiter !== undefined;

			let msg = message;
			if (msg === undefined) {
				if (deps.isTTY) {
					deps.stderr.write(
						"error: provide a message argument or pipe via stdin\n",
					);
					deps.exit(1);
					return;
				}
				msg = await readStdin();
			}

			const data = opts.hex
				? Buffer.from(msg.replace(/\s/g, ""), "hex")
				: Buffer.from(msg);
			const port = deps.createPort(buildPortOptions(opts));

			try {
				await port.open();
				deps.stderr.write(`opened ${opts.port}\n`);

				if (opts.wait !== undefined) {
					const waitMs = parseInt(opts.wait, 10);
					await new Promise((resolve) => setTimeout(resolve, waitMs));
					// Discard data buffered during wait (e.g. Arduino "ready" startup message)
					while (port.read() !== null) {
						// drain
					}
				}

				if (!waitMode) {
					await port.write(data);
					await port.drain();
					deps.stderr.write(`sent ${data.length} bytes\n`);
					await port.close();
					return;
				}

				const delimiter = opts.delimiter ?? "\n";
				const timeoutMs =
					opts.timeout !== undefined ? parseInt(opts.timeout, 10) : 30_000;
				const parser = new ReadlineParser({ delimiter });
				port.pipe(parser);

				await port.write(data);
				await port.drain();
				deps.stderr.write(
					`sent ${data.length} bytes, waiting for response...\n`,
				);

				await new Promise<void>((resolve, reject) => {
					const timer = setTimeout(
						() => reject(new Error("timeout")),
						timeoutMs,
					);
					parser.once("data", (line: Buffer) => {
						clearTimeout(timer);
						deps.stdout.write(`${line.toString()}\n`);
						resolve();
					});
				});

				await port.close();
			} catch (err) {
				if (port.isOpen) await port.close().catch(() => {});
				if (err instanceof Error && err.message === "timeout") {
					const ms =
						opts.timeout !== undefined ? parseInt(opts.timeout, 10) : 30_000;
					deps.stderr.write(`timeout: no response within ${ms}ms\n`);
					deps.exit(1);
					return;
				}
				deps.stderr.write(
					`error: ${err instanceof Error ? err.message : String(err)}\n`,
				);
				deps.exit(1);
			}
		},
	);

	// stream
	addPortOptions(
		prog
			.command("stream")
			.description("stream data from a port to stdout until Ctrl+C")
			.option("--raw", "output raw bytes instead of line-buffered text"),
	).action(
		async (opts: {
			port: string;
			baud: string;
			dataBits?: string;
			stopBits?: string;
			parity?: string;
			rtscts?: boolean;
			xon?: boolean;
			xoff?: boolean;
			raw?: boolean;
		}) => {
			const port = deps.createPort(buildPortOptions(opts));

			try {
				await port.open();
				deps.stderr.write(
					`streaming ${opts.port} @ ${opts.baud} baud — Ctrl+C to stop\n`,
				);

				if (opts.raw) {
					port.pipe(process.stdout);
				} else {
					const parser = new ReadlineParser({ delimiter: "\n" });
					port.pipe(parser);
					parser.on("data", (line: Buffer) => {
						deps.stdout.write(`${line.toString()}\n`);
					});
				}

				await new Promise<void>((resolve) => {
					process.once("SIGINT", async () => {
						deps.stderr.write("\nclosing...\n");
						if (opts.raw) port.unpipe(process.stdout);
						await port.close().catch(() => {});
						resolve();
					});
				});
			} catch (err) {
				if (port.isOpen) await port.close().catch(() => {});
				deps.stderr.write(
					`error: ${err instanceof Error ? err.message : String(err)}\n`,
				);
				deps.exit(1);
			}
		},
	);

	return prog;
}
