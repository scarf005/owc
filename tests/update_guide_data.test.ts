import { spawn } from "node:child_process"
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises"
import { execPath } from "node:process"
import { test } from "vite-plus/test"
import { assert, assertEquals } from "@std/assert"

const repository = new URL("../", import.meta.url)
const environment = {
  PATH: process.env.PATH ?? "",
  HOME: process.env.HOME ?? "",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
}

const command = (root: string, executable: string, args: string[]) =>
  new Promise<{ code: number; text: string }>((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: root,
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
    })
    let text = ""
    child.stdout.on("data", (chunk) => (text += chunk))
    child.stderr.on("data", (chunk) => (text += chunk))
    child
      .on("error", reject)
      .on("close", (code) => resolve({ code: code ?? -1, text }))
  })

// The permission flags confine the update recipe to its own repository.
const update = (root: string) =>
  command(root, execPath, [
    "--permission",
    "--allow-fs-read=.",
    "--allow-fs-write=.",
    "--allow-child-process",
    "scripts/update-guide-data.ts",
  ])

const fixture = async (
  options: {
    unchanged?: boolean
    crawlFails?: boolean
    validationFails?: boolean
  } = {},
) => {
  const root = await mkdtemp(`${process.cwd()}/.guide-update-tests-`)
  await mkdir(`${root}/scripts`, { recursive: true })
  await mkdir(`${root}/src/data`, { recursive: true })
  await mkdir(`${root}/public/guide-images`, { recursive: true })
  await mkdir(`${root}/tests/__snapshots__`, { recursive: true })
  await writeFile(`${root}/tests/__snapshots__/layout.json`, "0")
  await writeFile(
    `${root}/scripts/snapshots.ts`,
    `import { writeFile } from "node:fs/promises"
await writeFile("tests/__snapshots__/layout.json", "${
      options.unchanged ? 0 : 1
    }")\n`,
  )
  await copyFile(
    new URL("scripts/update-guide-data.ts", repository),
    `${root}/scripts/update-guide-data.ts`,
  )
  await writeFile(
    `${root}/.gitignore`,
    ".guide-update-*/\nsrc/data/*.json\npublic/guide-images/\n",
  )
  await writeFile(
    `${root}/package.json`,
    JSON.stringify({
      type: "module",
      scripts: {
        test: "node scripts/snapshots.ts",
        validate: "node scripts/validate.ts",
      },
    }),
  )
  const before = `${JSON.stringify({ revision: 0 }, null, 2)}\n`
  const after = `${JSON.stringify(
    { revision: options.unchanged ? 0 : 1 },
    null,
    2,
  )}\n`
  for (const name of ["guide", "overwatch"]) {
    await writeFile(`${root}/src/data/${name}.json`, before)
  }
  await writeFile(`${root}/public/guide-images/old.svg`, "old")
  await writeFile(
    `${root}/scripts/crawl-guide-data.ts`,
    options.crawlFails
      ? "process.exit(1)\n"
      : `
import { mkdir, writeFile } from "node:fs/promises"
await mkdir("public/guide-images", { recursive: true })
await writeFile("public/guide-images/${
          options.unchanged ? "old" : "new"
        }.svg", ${JSON.stringify(options.unchanged ? "old" : "new")})
for (const name of ["guide", "overwatch"]) await writeFile("src/data/" + name + ".json", ${JSON.stringify(
          after,
        )})
`,
  )
  await writeFile(
    `${root}/scripts/validate-guide-data.ts`,
    "// Fixture schema validation.\n",
  )
  await writeFile(
    `${root}/scripts/validate.ts`,
    options.validationFails
      ? "process.exit(1)\n"
      : "// Fixture project validation.\n",
  )
  for (const args of [
    ["init", "--initial-branch=main"],
    ["config", "user.name", "Fixture"],
    ["config", "user.email", "fixture@example.invalid"],
    ["config", "core.hooksPath", ".git/hooks"],
    ["add", "--force", "."],
    ["commit", "-m", "test: seed fixture"],
  ])
    assertEquals((await command(root, "git", args)).code, 0)
  return root
}

const withFixture = async (
  options: Parameters<typeof fixture>[0],
  test: (root: string) => Promise<void>,
) => {
  const root = await fixture(options)
  try {
    await test(root)
  } finally {
    assertEquals((await command(process.cwd(), "gio", ["trash", root])).code, 0)
  }
}

test("just update-db commits only generated data and includes new ignored images", () =>
  withFixture({}, async (root) => {
    const result = await update(root)
    assertEquals(result.code, 0, result.text)
    const files = (
      await command(root, "git", [
        "diff-tree",
        "--no-commit-id",
        "--name-only",
        "-r",
        "HEAD",
      ])
    ).text
      .trim()
      .split("\n")
      .sort()
    assertEquals(files, [
      "public/guide-images/new.svg",
      "public/guide-images/old.svg",
      "src/data/guide.json",
      "src/data/overwatch.json",
      "tests/__snapshots__/layout.json",
    ])
    assertEquals(
      (await command(root, "git", ["status", "--porcelain"])).text,
      "",
    )
  }))

test("just update-db creates no commit when data is unchanged", () =>
  withFixture({ unchanged: true }, async (root) => {
    const result = await update(root)
    assertEquals(result.code, 0, result.text)
    assert(result.text.includes("no commit created"))
    assertEquals(
      (await command(root, "git", ["rev-list", "--count", "HEAD"])).text.trim(),
      "1",
    )
  }))

test("just update-db rejects existing unstaged and staged changes", () =>
  withFixture({}, async (root) => {
    await writeFile(`${root}/personal.txt`, "user-owned")
    for (const staged of [false, true]) {
      if (staged) await command(root, "git", ["add", "personal.txt"])
      const result = await update(root)
      assert(result.code !== 0)
      assert(result.text.includes("existing changes"))
      assertEquals(
        JSON.parse(await readFile(`${root}/src/data/guide.json`, "utf8")),
        {
          revision: 0,
        },
      )
      assertEquals(await readFile(`${root}/personal.txt`, "utf8"), "user-owned")
    }
  }))

test("just update-db leaves original data intact when crawling fails", () =>
  withFixture({ crawlFails: true }, async (root) => {
    assert((await update(root)).code !== 0)
    assertEquals(
      (await command(root, "git", ["status", "--porcelain"])).text,
      "",
    )
    assertEquals(
      await readFile(`${root}/public/guide-images/old.svg`, "utf8"),
      "old",
    )
  }))

test("just update-db does not stage or commit data when validation fails", () =>
  withFixture({ validationFails: true }, async (root) => {
    assert((await update(root)).code !== 0)
    assertEquals(
      (await command(root, "git", ["diff", "--cached", "--name-only"])).text,
      "",
    )
    assertEquals(
      (await command(root, "git", ["rev-list", "--count", "HEAD"])).text.trim(),
      "1",
    )
    assertEquals(
      JSON.parse(await readFile(`${root}/src/data/guide.json`, "utf8")),
      {
        revision: 1,
      },
    )
  }))

test("update recipe permissions reject reads outside its repository", () =>
  withFixture({}, async (root) => {
    const outside = await realpath(new URL("README.md", repository))
    await writeFile(
      `${root}/scripts/read-outside.ts`,
      `import { readFile } from "node:fs/promises"\nawait readFile(${JSON.stringify(
        outside,
      )})\n`,
    )
    const result = await command(root, execPath, [
      "--permission",
      "--allow-fs-read=.",
      "--allow-fs-write=.",
      "--allow-child-process",
      "scripts/read-outside.ts",
    ])
    assert(result.code !== 0)
    assert(result.text.includes("ERR_ACCESS_DENIED"), result.text)
  }))

test("just update-db respects a rejecting commit hook", () =>
  withFixture({}, async (root) => {
    await writeFile(`${root}/.git/hooks/pre-commit`, "#!/bin/sh\nexit 1\n")
    await chmod(`${root}/.git/hooks/pre-commit`, 0o755)
    const result = await update(root)
    assert(result.code !== 0, result.text)
    assertEquals(
      (await command(root, "git", ["rev-list", "--count", "HEAD"])).text.trim(),
      "1",
    )
    assert(
      (
        await command(root, "git", ["diff", "--cached", "--name-only"])
      ).text.includes("guide.json"),
    )
  }))
