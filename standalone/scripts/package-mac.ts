import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import { packager } from "@electron/packager";

const name = "Loopy Bots";
const [folder] = await packager({
  name,
  dir: ".",
  out: "release",
  platform: "darwin",
  appBundleId: "io.github.aaf1007.loopy.bots",
  icon: "assets/Loopy.icns",
  asar: true,
  overwrite: true,
  prune: false,
  ignore: /^\/(?!package\.json$|index\.html$|LICENSE$|dist(?:\/|$))/,
});
if (!folder) throw new Error("The Mac package was not created.");
const app = NodePath.join(folder, name + ".app");
NodeChildProcess.execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], {
  stdio: "inherit",
});
NodeChildProcess.execFileSync("codesign", ["--verify", "--deep", "--strict", app], {
  stdio: "inherit",
});
console.log(NodePath.resolve(app));
