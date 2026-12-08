import { spawn } from "node:child_process"
import { copyFile, mkdir, mkdtemp, realpath, rename } from "node:fs/promises"
import { execPath } from "node:process"

const artifacts = [
  "src/data/guide.json",
  "src/data/overwatch.json",
  "public/guide-images",
  "tests/__snapshots__",
]

const run = (options: {
  command: string
  args: string[]
  cwd?: string
  capture?: boolean
  successCodes?: number[]
}) =>
  new Promise<{ code: number; text: string }>((resolve, reject) => {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      stdio: ["ignore", options.capture ? "pipe" : "inherit", "inherit"],
    })
    let output = ""
    child.stdout?.on("data", (chunk) => (output += chunk))
    child.on("error", reject).on("close", (code) => {
      if (!(options.successCodes ?? [0]).includes(code ?? -1)) {
        reject(
          new Error(
            `${options.command} ${options.args.join(" ")} failed (${code})`,
          ),
        )
      } else resolve({ code: code ?? 0, text: output.trim() })
    })
  })

const git = (args: string[], successCodes = [0]) =>
  run({ command: "git", args, capture: true, successCodes })

const assertClean = async () => {
  if ((await git(["status", "--porcelain"])).text) {
    throw new Error(
      "Commit or move existing changes before updating guide data.",
    )
  }
}

export const updateGuideData = async () => {
  const root = await realpath(process.cwd())
  if ((await git(["rev-parse", "--show-toplevel"])).text !== root) {
    throw new Error("Run from the repository root.")
  }
  await assertClean()
  const scratch = await mkdtemp(`${root}/.guide-update-`)
  try {
    await mkdir(`${scratch}/src/data`, { recursive: true })
    await run({
      command: execPath,
      args: [`${root}/scripts/crawl-guide-data.ts`],
      cwd: scratch,
    })
    await run({
      command: execPath,
      args: ["scripts/validate-guide-data.ts", `${scratch}/src/data`],
    })
    await assertClean()
    await run({ command: "gio", args: ["trash", "public/guide-images"] })
    await rename(`${scratch}/public/guide-images`, "public/guide-images")
    for (const path of artifacts.slice(0, 2)) {
      await copyFile(`${scratch}/${path}`, path)
    }
    await run({
      command: "pnpm",
      args: ["run", "test", "-t", "screenshots stay stable", "-u"],
    })
    await run({ command: "pnpm", args: ["run", "validate"] })
    if ((await git(["diff", "--cached", "--name-only"])).text) {
      throw new Error(
        "The index changed during the update; nothing was staged by this script.",
      )
    }
    const paths = [
      ...(await git(["diff", "--name-only", "-z"])).text.split("\0"),
      ...(
        await git(["ls-files", "--others", "--exclude-standard", "-z"])
      ).text.split("\0"),
    ].filter(Boolean)
    if (
      paths.some(
        (path) =>
          !artifacts.some(
            (artifact) => path === artifact || path.startsWith(`${artifact}/`),
          ),
      )
    ) {
      throw new Error(
        "Unrelated files changed during the update; nothing was staged by this script.",
      )
    }
    await git(["add", "--force", "--", ...artifacts])
    if ((await git(["diff", "--cached", "--quiet"], [0, 1])).code === 0) {
      console.log("Guide data is unchanged; no commit created.")
      return
    }
    await run({
      command: "git",
      args: ["commit", "-m", "feat: refresh Namu hero and map guide data"],
    })
  } finally {
    await run({ command: "gio", args: ["trash", scratch] })
  }
}

if (import.meta.main) {
  await updateGuideData().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
