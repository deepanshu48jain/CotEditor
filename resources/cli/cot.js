#!/usr/bin/env node
/**
 * cot — command-line launcher for CotEditor for Windows.
 *
 * Talks to the running app over its named pipe. Usage:
 *   cot [options] [file ...]
 *   echo text | cot -
 *
 * Options:
 *   -w, --wait          wait until the opened documents are closed (git editor)
 *   -n, --new           create a new untitled document
 *   -s, --syntax NAME   set the syntax of the opened document
 *   -l, --line LINE     jump to LINE (1-based; negative counts from the end)
 *   -c, --column COL    jump to COL on the target line
 *   -g, --background    open without activating the window
 *   -r, --readonly      open the document(s) as read-only
 *       --goto SPEC     file:line[:column] shorthand (long-only)
 *   -h, --help          show this help
 *
 * Breaking change vs. earlier port builds: `-g` now means `--background`
 * (upstream semantics); the file:line[:column] shorthand is the long-only
 * `--goto`.
 */
'use strict'

const net = require('node:net')
const os = require('node:os')
const path = require('node:path')

function pipePath() {
  const user = os.userInfo().username.replace(/[^\w.-]/g, '_')
  return `\\\\.\\pipe\\coteditor-cli-${user}`
}

function printHelp() {
  console.log(
    [
      'usage: cot [-wngr] [-s syntax] [-l line [-c column]] [--goto file:line[:column]] [file ...]',
      '       <command> | cot -    pipe stdin into a new document',
      '',
      '  -w, --wait        wait until the documents are closed',
      '  -n, --new         create a new untitled document',
      '  -s, --syntax      syntax name for the opened document',
      '  -l, --line        jump to line (1-based)',
      '  -c, --column      jump to column',
      '  -g, --background  open without activating the window',
      '  -r, --readonly    open the document(s) as read-only',
      '      --goto        file:line[:column] (long-only)',
      '  -h, --help        show this help',
      '',
      'Note: -g now means --background (was --goto). Use the long-only --goto for',
      'the file:line[:column] shorthand.',
    ].join('\n'),
  )
}

function parseArgs(argv) {
  const request = { files: [] }
  let readStdin = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    switch (arg) {
      case '-h':
      case '--help':
        printHelp()
        process.exit(0)
        break
      case '-w':
      case '--wait':
        request.wait = true
        break
      case '-n':
      case '--new':
        request.new = true
        break
      case '-s':
      case '--syntax':
        request.syntax = argv[++i]
        break
      case '-l':
      case '--line':
        request.line = parseInt(argv[++i], 10)
        break
      case '-c':
      case '--column':
        request.column = parseInt(argv[++i], 10)
        break
      case '-g':
      case '--background':
        request.background = true
        break
      case '-r':
      case '--readonly':
        request.readOnly = true
        break
      case '--goto': {
        const spec = argv[++i] ?? ''
        const match = /^(.+?):(-?\d+)(?::(-?\d+))?$/.exec(spec)
        if (match) {
          request.files.push(path.resolve(match[1]))
          request.line = parseInt(match[2], 10)
          if (match[3] !== undefined) request.column = parseInt(match[3], 10)
        } else if (spec) {
          request.files.push(path.resolve(spec))
        }
        break
      }
      case '-':
        readStdin = true
        break
      default:
        if (arg.startsWith('-')) {
          console.error(`cot: unknown option: ${arg}`)
          process.exit(2)
        }
        request.files.push(path.resolve(arg))
    }
  }
  return { request, readStdin }
}

async function readAllStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

async function main() {
  const { request, readStdin } = parseArgs(process.argv.slice(2))
  if (readStdin) request.stdinText = await readAllStdin()
  if (request.files.length === 0 && !request.new && request.stdinText === undefined) {
    // bare `cot`: just bring the app forward with a new document
    request.new = true
  }

  const socket = net.connect(pipePath())
  socket.on('error', () => {
    console.error('cot: CotEditor is not running.')
    process.exit(1)
  })
  socket.on('connect', () => {
    socket.write(`${JSON.stringify(request)}\n`)
  })

  let buffer = ''
  let gotAck = false
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8')
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      let reply
      try {
        reply = JSON.parse(line)
      } catch {
        continue
      }
      if (!reply.ok) {
        console.error(`cot: ${reply.error ?? 'failed'}`)
        socket.destroy()
        process.exit(1)
      }
      if (!request.wait) {
        socket.destroy()
        process.exit(0)
      }
      if (gotAck) {
        // second reply = all waited documents closed
        socket.destroy()
        process.exit(0)
      }
      gotAck = true
    }
  })
  socket.on('close', () => {
    // server went away while waiting: treat as done
    process.exit(0)
  })
}

void main()
