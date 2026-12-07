/**
 * Checks for a Ruff release tag, moves the ruff git dependencies to it (and the
 * Rust toolchain to Ruff's own), and runs the checks. Exits 1 when they fail.
 *
 * The daily maintenance automation runs this locally, then does any fixing,
 * review, PR and release itself. Nothing is committed or pushed here.
 */
import { $, CargoToml, semver } from "automation";
import { Octokit } from "octokit";

const rootDirPath = $.path(import.meta.dirname!).parentOrThrow();
const cargoToml = new CargoToml(rootDirPath.join("Cargo.toml"));
const cargoTomlVersion = getRuffCargoTomlTag(cargoToml.text());

$.logStep("Getting latest version...");
const latestTag = await getLatestRuffTag();
if (cargoTomlVersion.tag === latestTag.tag) {
  $.log("No new update found. Exiting.");
  Deno.exit(0);
}

try {
  rootDirPath.join("Cargo.lock").removeSync();
} catch {
  // ignore
}

$.log("Found new version.");
$.logStep("Updating rust-toolchain.toml...");
await updateRustToolchain(latestTag.tag);
$.logStep("Updating Cargo.toml...");
const isPatchBump = cargoTomlVersion.version.major === latestTag.version.major
  && cargoTomlVersion.version.minor === latestTag.version.minor;
cargoToml.replaceAll(cargoTomlVersion.tag, latestTag.tag);

$.logStep("Running checks (test + clippy + wasm build)...");
const checks = await runChecks();
const bumpKind = isPatchBump ? "patch" : "minor";
if (!checks.passed) {
  $.logError("Failed checks output:", checks.output);
}
$.log(
  `Updated Ruff ${cargoTomlVersion.tag} -> ${latestTag.tag} (${bumpKind}). Checks ${
    checks.passed ? "passed" : "failed"
  }.`,
);
Deno.exit(checks.passed ? 0 : 1);

// the checks that must pass before releasing. clippy is included because CI
// denies its warnings, and the wasm release build is included because that is
// what actually ships. `inheritPiped` + `captureCombined` streams the output
// live while also capturing it so the failures can be repeated at the end.
async function runChecks(): Promise<{ passed: boolean; output: string }> {
  const results = [];
  for (const command of checkCommands()) {
    results.push(await capture(command()));
  }
  const failures = results.filter((r) => r.code !== 0);
  return {
    passed: failures.length === 0,
    output: failures.map((r) => r.combined).join("\n\n"),
  };
}

function capture(command: ReturnType<typeof $>) {
  return command
    .stdout("inheritPiped")
    .stderr("inheritPiped")
    .captureCombined()
    .noThrow();
}

// a function (not a top-level const) so it is hoisted -- `runChecks` is called
// from top-level code above before a const declared here would be initialized.
function checkCommands() {
  return [
    () => $`cargo test`,
    () => $`cargo clippy --all-targets --all-features -- -D warnings`,
    () => $`cargo build --target wasm32-unknown-unknown --features wasm --release`,
  ];
}

function getRuffCargoTomlTag(text: string) {
  const match = text.match(/git = \"https:\/\/github.com\/astral-sh\/ruff\", tag = \"([^\"]+)\"/);
  const tag = match?.[1];
  if (tag == null) {
    throw new Error("Could not find tag in Cargo.toml.");
  }
  $.logLight("Found tag in Cargo.toml:", tag);
  return {
    tag,
    version: tagToVersion(tag),
  };
}

async function getLatestRuffTag() {
  const tags = await getGitTags();
  $.logLight("Found tags:\n" + tags.map(v => ` * ${v}`).join("\n"));
  const versionWithTag = tags
    .map(tag => ({ tag, version: tagToVersion(tag) }));
  versionWithTag.sort((a, b) => semver.compare(a.version, b.version));
  const latestTag = versionWithTag.at(-1);
  if (latestTag == null) {
    throw new Error("Could not find tag.");
  }
  $.logLight("Latest tag:", latestTag.tag);
  return latestTag;
}

function tagToVersion(tag: string) {
  return semver.parse(tag.replace(/^v/, ""));
}

async function updateRustToolchain(tag: string) {
  const content = await $.request(
    `https://api.github.com/repos/astral-sh/ruff/contents/rust-toolchain.toml?ref=${encodeURIComponent(tag)}`,
  ).header(getGitHubHeaders()).text();
  const match = content.match(/channel\s*=\s*"([^"]+)"/);
  if (match == null) {
    throw new Error("Could not find channel in ruff's rust-toolchain.toml.");
  }
  const ruffRustVersion = match[1];
  const toolchainPath = rootDirPath.join("rust-toolchain.toml");
  const localContent = toolchainPath.readTextSync();
  const localMatch = localContent.match(/channel\s*=\s*"([^"]+)"/);
  if (localMatch == null) {
    throw new Error("Could not find channel in local rust-toolchain.toml.");
  }
  if (localMatch[1] !== ruffRustVersion) {
    $.log(`Updating Rust toolchain: ${localMatch[1]} -> ${ruffRustVersion}`);
    toolchainPath.writeTextSync(localContent.replace(localMatch[0], `channel = "${ruffRustVersion}"`));
  } else {
    $.log(`Rust toolchain already at ${ruffRustVersion}.`);
  }
}

async function getGitTags(): Promise<string[]> {
  const client = new Octokit({ auth: Deno.env.get("GITHUB_TOKEN") });

  const tags = await client.paginate("GET /repos/{owner}/{repo}/tags", {
    owner: "astral-sh",
    repo: "ruff",
    per_page: 100,
  });

  return tags.map(tag => tag.name);
}

// Asks the GitHub API for raw file content. It authenticates when there's a
// token, since unauthenticated requests get rate limited on the runners' shared IPs.
function getGitHubHeaders(): Record<string, string> {
  const token = Deno.env.get("GITHUB_TOKEN");
  return {
    accept: "application/vnd.github.raw+json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}
