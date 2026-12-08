import { spawn } from "node:child_process"
import { mkdir, mkdtemp, readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { execPath } from "node:process"
import { fileURLToPath } from "node:url"

const TAG_PREFIX = "guide-data-"
const ASSET = "guide-data.tar.gz"
const DATA_FILES = ["src/data/guide.json", "src/data/overwatch.json"]
const root = fileURLToPath(new URL("..", import.meta.url))

const run = (options: {
  command: string
  args: string[]
  cwd?: string
  capture?: boolean
}) =>
  new Promise<string>((resolve, reject) => {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      stdio: ["ignore", options.capture ? "pipe" : "inherit", "inherit"],
    })
    let output = ""
    child.stdout?.on("data", (chunk) => (output += chunk))
    child
      .on("error", reject)
      .on("close", (code) =>
        code === 0
          ? resolve(output.trim())
          : reject(
              new Error(`${options.command} ${options.args.join(" ")} failed`),
            ),
      )
  })

const latestTag = async () => {
  const releases: { tagName: string }[] = JSON.parse(
    await run({
      command: "gh",
      args: ["release", "list", "--json", "tagName", "--limit", "50"],
      capture: true,
    }),
  )
  return releases
    .map((release) => release.tagName)
    .filter((tag) => tag.startsWith(TAG_PREFIX))
    .sort()
    .at(-1)
}

const sameData = async (left: string, right: string) => {
  for (const path of DATA_FILES) {
    const [a, b] = await Promise.all([
      readFile(`${left}/${path}`, "utf8"),
      readFile(`${right}/${path}`, "utf8"),
    ])
    if (a !== b) return false
  }
  return true
}

const publish = async (dir: string) => {
  const fresh = `${dir}/fresh`
  await mkdir(`${fresh}/src/data`, { recursive: true })
  await run({
    command: execPath,
    args: [`${root}scripts/crawl-guide-data.ts`],
    cwd: fresh,
  })
  await run({
    command: execPath,
    args: [`${root}scripts/validate-guide-data.ts`, `${fresh}/src/data`],
  })

  const tag = await latestTag()
  if (tag) {
    const previous = `${dir}/previous`
    await run({
      command: "gh",
      args: ["release", "download", tag, "--pattern", ASSET, "--dir", previous],
    })
    await run({
      command: "tar",
      args: ["xzf", `${previous}/${ASSET}`, "-C", previous],
    })
    if (await sameData(fresh, previous)) {
      console.log(`Unchanged since ${tag}`)
      return
    }
  }

  const archive = `${dir}/${ASSET}`
  await run({
    command: "tar",
    args: ["czf", archive, "-C", fresh, ...DATA_FILES, "public/guide-images"],
  })
  const date = new Date().toISOString().slice(0, 10)
  await run({
    command: "gh",
    args: [
      "release",
      "create",
      `${TAG_PREFIX}${date}`,
      archive,
      "--title",
      `Guide data ${date}`,
      "--notes",
      "Crawled from namu.wiki",
      "--latest=false",
    ],
  })
}

const main = async () => {
  // gio trash cannot handle /tmp, so keep scratch space in the XDG cache.
  const cache = `${process.env.XDG_CACHE_HOME ?? `${homedir()}/.cache`}/owc`
  await mkdir(cache, { recursive: true })
  const dir = await mkdtemp(`${cache}/publish-`)
  try {
    await publish(dir)
  } finally {
    await run({ command: "gio", args: ["trash", dir] })
  }
}

if (import.meta.main) {
  await main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
