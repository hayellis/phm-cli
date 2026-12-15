import { Command } from "commander";
import { spawn } from "node:child_process";
import { styleText } from "node:util";
import { defaultConfigDir } from "../config.js";
import { VERSION } from "../version.js";
import {
  PACKAGE_NAME,
  compareVersions,
  fetchLatestVersion,
  isPackageInstall,
  npmBin,
  registryArgs,
  selfPath,
  writeCache,
} from "../update.js";

function npmInstall(version: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(npmBin, ["install", "--global", `${PACKAGE_NAME}@${version}`, ...registryArgs], {
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

export function updateCommand(): Command {
  return new Command("update")
    .description(`Check for a newer phm-cli and install it (npm install -g ${PACKAGE_NAME}).`)
    .option("--check", "only report whether an update is available (exit 1 if there is one)")
    .action(async (flags: { check?: boolean }) => {
      let latest: string;
      try {
        latest = await fetchLatestVersion();
      } catch (err) {
        throw new Error(
          `Could not look up the latest version of ${PACKAGE_NAME}: ${err instanceof Error ? err.message : String(err)}\n` +
            "Is ~/.npmrc set up for GitHub Packages? See the README's \"Releasing\" section.",
        );
      }
      await writeCache(defaultConfigDir(), latest).catch(() => undefined);

      if (compareVersions(latest, VERSION) <= 0) {
        console.log(styleText("green", `phm-cli ${VERSION} is up to date.`));
        return;
      }
      console.log(`phm-cli ${latest} is available (you have ${VERSION}).`);
      if (flags.check) {
        process.exitCode = 1;
        return;
      }
      if (!isPackageInstall(selfPath())) {
        console.log(styleText("yellow", "This phm-cli runs from a source checkout; update it with git pull and mise run build."));
        process.exitCode = 1;
        return;
      }
      const code = await npmInstall(latest);
      if (code !== 0) throw new Error(`npm install exited with code ${code}.`);
      console.log(styleText("green", `Updated to phm-cli ${latest}.`));
    });
}
