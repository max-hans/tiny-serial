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

## Development

```bash
bun run build:debug   # Rust (debug) + TypeScript
bun run test          # run all tests
bun run test:bun      # bun test (pure TS layer only)
```

Hardware tests require `socat`: `./scripts/test-hardware.sh`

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
