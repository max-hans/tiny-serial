/**
 * Hardware integration tests — require a real Arduino running arduino/test-device/test-device.ino.
 *
 * Usage:
 *   ARDUINO_PORT=/dev/cu.usbserial-XXXXX bun test __test__/arduino.spec.ts
 *   ARDUINO_PORT=/dev/cu.usbserial-XXXXX ARDUINO_BAUD=9600 bun test __test__/arduino.spec.ts
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

const PORT = process.env.ARDUINO_PORT ?? "";
const BAUD = process.env.ARDUINO_BAUD ?? "9600";
const WAIT = 2500; // ms — covers DTR reset + bootloader + sketch start
const BUDGET = WAIT + 1000; // ms — response timeout headroom

const skip = !PORT;

function cli(...args: string[]): {
	stdout: string;
	stderr: string;
	status: number;
} {
	const result = spawnSync("tiny-serial", args, {
		encoding: "utf8",
		timeout: BUDGET + 5000,
	});
	return {
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? "",
		status: result.status ?? 1,
	};
}

function write(...args: string[]): ReturnType<typeof cli> {
	return cli("write", "-p", PORT, "-b", BAUD, "--wait", String(WAIT), ...args);
}

describe.skipIf(skip)("arduino hardware", () => {
	// ── list ────────────────────────────────────────────────────────────────────

	describe("list", () => {
		test("port appears in output", () => {
			const { stdout, status } = cli("list");
			expect(status).toBe(0);
			expect(stdout).toContain(PORT);
		});

		test("--json contains path field", () => {
			const { stdout, status } = cli("list", "--json");
			expect(status).toBe(0);
			expect(stdout).toContain('"path"');
		});
	});

	// ── write fire-and-forget ───────────────────────────────────────────────────

	describe("write (fire-and-forget)", () => {
		test("exits 0", () => {
			const { status } = cli("write", "-p", PORT, "-b", BAUD, "PING\n");
			expect(status).toBe(0);
		});
	});

	// ── write --timeout (request / response) ────────────────────────────────────

	describe("write --timeout", () => {
		test("PING → PONG", () => {
			const { stdout, status } = write("--timeout", String(BUDGET), "PING\n");
			expect(status).toBe(0);
			expect(stdout).toContain("PONG");
		});

		test("ECHO round-trip", () => {
			const { stdout, status } = write(
				"--timeout",
				String(BUDGET),
				"ECHO hello\n",
			);
			expect(status).toBe(0);
			expect(stdout).toContain("hello");
		});

		test("ID response", () => {
			const { stdout, status } = write("--timeout", String(BUDGET), "ID\n");
			expect(status).toBe(0);
			expect(stdout).toContain("tiny-serial-test");
		});

		test("SLOW 500 ms within budget", () => {
			const { stdout, status } = write(
				"--timeout",
				String(BUDGET),
				"SLOW 500\n",
			);
			expect(status).toBe(0);
			expect(stdout).toContain("OK");
		});

		test("SLOW 5000 ms exceeds 500 ms timeout → exit 1", () => {
			const { status } = write("--timeout", "500", "SLOW 5000\n");
			expect(status).toBe(1);
		});
	});

	// ── write --delimiter ────────────────────────────────────────────────────────

	describe("write --delimiter", () => {
		test("CRLF response with \\r\\n delimiter", () => {
			const { stdout, status } = write(
				"--timeout",
				String(BUDGET),
				"--delimiter",
				"\r\n",
				"CRLF\n",
			);
			expect(status).toBe(0);
			expect(stdout).toContain("hello");
		});
	});

	// ── stream ───────────────────────────────────────────────────────────────────
	// spawnSync with timeout kills the process after the window and returns
	// captured stdout — simpler than async spawn + kill and avoids Bun's
	// child_process pipe buffering issues.

	describe("stream", () => {
		const STREAM_WAIT_MS = WAIT + 2000; // wait for DTR reset + sketch start

		test(
			"receives 'ready' on boot",
			() => {
				const { stdout } = spawnSync(
					"tiny-serial",
					["stream", "-p", PORT, "-b", BAUD],
					{
						encoding: "utf8",
						timeout: STREAM_WAIT_MS,
					},
				);
				expect(stdout).toContain("ready");
			},
			STREAM_WAIT_MS + 3000,
		);

		test(
			"--raw receives bytes",
			() => {
				const { stdout } = spawnSync(
					"tiny-serial",
					["stream", "-p", PORT, "-b", BAUD, "--raw"],
					{
						timeout: STREAM_WAIT_MS,
					},
				);
				expect((stdout as Buffer).length).toBeGreaterThan(0);
			},
			STREAM_WAIT_MS + 3000,
		);
	});
});
