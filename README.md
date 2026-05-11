![header image](.github/res/header.png)

# tiny-serial

tiny-serial is a serial port library for Node.js that also works in [Bun](https://bun.sh). It uses a thin native layer written in Rust for OS syscalls. All streams, parsers, and the mock API are written in TypeScript.

![npm version](https://img.shields.io/npm/v/tiny-serial?color=red)

## Motivation

This library is strongly inspired by `serialport/node-serialport`. However, it is currently not supported in Bun as documented in various Github issues. The reasons seem to lie in how NodeJS handles native modules (libuv) as opposed to Bun.

**tiny-serial** uses a thin layer written in Rust to circumvent this.

The library is small and doesn't cover the full functionality of serialport, but comes with all the basic functions you would expect.

## Install

```bash
npm install tiny-serial
yarn install tiny-serial
pnpm install tiny-serial
bun add tiny-serial
```

## Usage

### Open a port and read lines

```ts
import { SerialPort, ReadlineParser } from 'tiny-serial'

const port = new SerialPort({ path: '/dev/ttyUSB0', baudRate: 9600 })
const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }))

await port.open()

parser.on('data', (line: Buffer) => console.log(line.toString()))
```

### Write data

```ts
await port.write('hello\n')
await port.write(Buffer.from([0x01, 0x02, 0x03]))
```

### Close

```ts
await port.close()
```

### List available ports

```ts
const ports = await SerialPort.list()
// [{ path: '/dev/ttyUSB0', portType: 'UsbPort' }, ...]
```

### Handle errors

`open()`, `write()`, and `drain()` reject on failure. Unsolicited errors (e.g. device disconnected mid-stream) emit an `'error'` event.

```ts
try {
  await port.open()
} catch (err) {
  console.error('failed to open:', err.message)
}

port.on('error', (err) => console.error('port error:', err.message))
```

### Async iteration

`SerialPort` extends `Readable`, so you can iterate over incoming data:

```ts
await port.open()

for await (const chunk of port) {
  console.log(chunk) // Buffer
}
```

## API

### `new SerialPort(options)`

```ts
interface SerialPortOptions {
  path: string
  baudRate: number
  dataBits?: 5 | 6 | 7 | 8
  stopBits?: 1 | 1.5 | 2
  parity?: 'none' | 'odd' | 'even' | 'mark' | 'space'
  rtscts?: boolean
  xon?: boolean
  xoff?: boolean
}
```

| Method | Returns | Description |
|---|---|---|
| `open()` | `Promise<void>` | Open the port |
| `close()` | `Promise<void>` | Close the port |
| `write(data)` | `Promise<void>` | Write a buffer or string |
| `drain()` | `Promise<void>` | Wait for output buffer to flush |
| `SerialPort.list()` | `Promise<PortInfo[]>` | List available ports |

### Parsers

Pipe the port into a parser to transform the raw byte stream:

```ts
const parser = port.pipe(new ReadlineParser({ delimiter: '\r\n' }))
parser.on('data', (line: Buffer) => { ... })
```

| Parser | Description |
|---|---|
| `ReadlineParser` | Split on a delimiter string (default `\n`) |
| `ByteLengthParser` | Emit fixed-size chunks |
| `RegexParser` | Split on a regex match |
| `InterByteTimeoutParser` | Emit after a silence gap (ms) |

### `MockSerialPort`

Drop-in replacement with no native dependencies — use in tests and CI.

```ts
import { MockSerialPort } from 'tiny-serial'

const port = new MockSerialPort({ path: '/dev/mock', baudRate: 9600 })
await port.open()

// Register a request/response pair
port.mockReply('AT\r', 'OK\r\n', 10)

const parser = port.pipe(new ReadlineParser({ delimiter: '\r\n' }))
parser.on('data', (line: Buffer) => console.log(line.toString())) // 'OK'

await port.write('AT\r')
```

## Testing with dependency injection

`SerialPort` accepts an optional second constructor argument for injecting a mock native implementation. This lets you test your own code against the real `SerialPort` class without a connected device:

```ts
import { SerialPort, type INativeSerialPort, type INativeSerialPortClass } from 'tiny-serial'

class MockNative implements INativeSerialPort {
  open(_path: string, _baud: number, cb: (err: Error | null, data: Buffer) => void) {
    // simulate incoming data
    setTimeout(() => cb(null, Buffer.from('hello\n')), 10)
  }
  write(_data: Buffer) { return Promise.resolve() }
  drain() { return Promise.resolve() }
  close() {}
}

const port = new SerialPort({ path: '/dev/ttyUSB0', baudRate: 9600 }, MockNative as unknown as INativeSerialPortClass)
await port.open()
```

## CLI

The package ships a `tiny-serial` binary for debugging and reverse engineering without writing code.

### List ports

```bash
tiny-serial list
tiny-serial list --json
```

### Write to a port

```bash
tiny-serial write -p /dev/ttyUSB0 -b 9600 "hello\n"

# pipe from stdin
echo "hello" | tiny-serial write -p /dev/ttyUSB0 -b 9600

# hex data
tiny-serial write -p /dev/ttyUSB0 -b 9600 --hex "deadbeef"
```

### Write and wait for a response

Adding `--timeout` and/or `--delimiter` enables wait mode. The response is written to stdout; status messages go to stderr.

```bash
# wait up to 2 s for a newline-terminated response
tiny-serial write -p /dev/ttyUSB0 -b 9600 --timeout 2000 "AT\r\n"

# wait for a custom delimiter (no timeout = 30 s default)
tiny-serial write -p /dev/ttyUSB0 -b 9600 --delimiter "\r\n" "AT\r\n"

# pipe the response to a file
tiny-serial write -p /dev/ttyUSB0 -b 9600 --timeout 2000 "ping\n" > response.txt
```

Exits 0 on success, 1 on timeout.

### Arduino / DTR-reset boards

Opening a serial port asserts DTR, which resets Arduino boards. Use `--wait <ms>` to pause after the port opens and before the message is sent, giving the bootloader time to finish and the sketch time to start. Any data received during the wait (e.g. a startup `ready` message) is discarded automatically.

```bash
# wait 2.5 s for the sketch to start, then send PING and wait for PONG
tiny-serial write -p /dev/ttyUSB0 -b 9600 --wait 2500 --timeout 3500 "PING\n"
```

### Stream a port

```bash
# line-buffered (default)
tiny-serial stream -p /dev/ttyUSB0 -b 9600

# raw bytes — pipe to hexdump, log files, etc.
tiny-serial stream -p /dev/ttyUSB0 -b 9600 --raw > capture.bin

# log to file (data → file, status → terminal)
tiny-serial stream -p /dev/ttyUSB0 -b 9600 > session.log
```

Press Ctrl+C to stop.

### Port options

All `write` and `stream` subcommands accept the full set of port options:

| Flag | Default | Description |
|---|---|---|
| `-p, --port <path>` | — | port path (required) |
| `-b, --baud <rate>` | — | baud rate (required) |
| `--data-bits <n>` | 8 | 5, 6, 7, or 8 |
| `--stop-bits <n>` | 1 | 1, 1.5, or 2 |
| `--parity <type>` | none | none, odd, even, mark, or space |
| `--rtscts` | off | RTS/CTS flow control |
| `--xon` / `--xoff` | off | XON/XOFF software flow control |

## Development

```bash
bun run build:debug   # Rust (debug) + TypeScript
bun run test          # run all tests
bun run test:bun      # bun test (pure TS layer only)
```

Virtual-port tests require `socat`: `./scripts/test-hardware.sh`

Arduino hardware tests use `__test__/arduino.spec.ts`. Flash `arduino/test-device/test-device.ino` to any Arduino, then:

```bash
ARDUINO_PORT=/dev/ttyUSB0 bun test __test__/arduino.spec.ts
# optional baud override (default 9600)
ARDUINO_PORT=/dev/ttyUSB0 ARDUINO_BAUD=115200 bun test __test__/arduino.spec.ts
```

All Arduino tests are skipped automatically when `ARDUINO_PORT` is not set, so `bun test` always passes without hardware.

## Performance

Parser benchmarks vs. the `serialport` package:

|     | Task name                                              | Latency avg (ns) | Latency med (ns) | Throughput avg (ops/s) | Throughput med (ops/s) | Samples |
| --- | ------------------------------------------------------ | ---------------- | ---------------- | ---------------------- | ---------------------- | ------- |
| 0   | tiny-serial ReadlineParser — 100 lines × 64 B          | 51297 ± 2.48%    | 47084 ± 1251.0   | 20640 ± 0.13%          | 21239 ± 579            | 19495   |
| 1   | serialport ReadlineParser — 100 lines × 64 B           | 106603 ± 3.73%   | 98959 ± 5041.0   | 9921 ± 0.22%           | 10105 ± 519            | 9381    |
| 2   | tiny-serial ByteLengthParser — 1000 B / 8-byte packets | 9253.0 ± 5.55%   | 8083.0 ± 500.00  | 119869 ± 0.08%         | 123716 ± 8140          | 108074  |
| 3   | serialport ByteLengthParser — 1000 B / 8-byte packets  | 9155.4 ± 1.62%   | 8458.0 ± 500.00  | 114533 ± 0.08%         | 118231 ± 6769          | 109226  |
| 4   | tiny-serial RegexParser — 100 lines × 64 B             | 22288 ± 1.02%    | 20875 ± 1292.0   | 46899 ± 0.11%          | 47904 ± 3051           | 44868   |
| 5   | serialport RegexParser — 100 lines × 64 B              | 28545 ± 0.72%    | 26875 ± 791.00   | 36010 ± 0.10%          | 37209 ± 1119           | 35033   |

## License

MIT
