#!/usr/bin/env node

const { spawn } = require("node:child_process")

function run() {
  const env = { ...process.env }

  // This variable makes Electron behave like plain Node.
  // Some sandboxed environments set it globally, which breaks desktop startup.
  delete env.ELECTRON_RUN_AS_NODE

  const electronBinary = require("electron")
  const args = [".", ...process.argv.slice(2)]

  const child = spawn(electronBinary, args, {
    stdio: "inherit",
    env
  })

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal)
      return
    }
    process.exit(code ?? 0)
  })
}

run()
