import { expect, it } from "vite-plus/test";

import { repositorySetupAction } from "./RepositorySetupSection.logic";

const plainFolder = { isRepo: false, hasPrimaryRemote: false };
const localRepository = { isRepo: true, hasPrimaryRemote: false };
const projectFolder = {
  isScratch: false,
  tracksRepositories: false,
  worktreePath: null,
  taskFolder: null,
};
const offered = {
  gitStatus: plainFolder,
  canWriteSourceControl: true,
  threadFolder: projectFolder,
};

it.each([
  ["a plain project folder", {}, "initialize"],
  ["a plain folder without write access", { canWriteSourceControl: false }, "initialize"],
  ["a repository without a remote", { gitStatus: localRepository }, "publish"],
  [
    "a repository without a remote or write access",
    { gitStatus: localRepository, canWriteSourceControl: false },
    null,
  ],
  ["a hosted repository", { gitStatus: { isRepo: true, hasPrimaryRemote: true } }, null],
  ["a status still loading", { gitStatus: null }, null],
  ["a No project thread", { threadFolder: { ...projectFolder, isScratch: true } }, null],
  ["a project still loading", { threadFolder: { ...projectFolder, isScratch: null } }, null],
  [
    "a folder that only tracks repositories",
    { threadFolder: { ...projectFolder, tracksRepositories: true } },
    null,
  ],
  [
    "a task folder inside someone else's repository",
    {
      gitStatus: localRepository,
      threadFolder: {
        ...projectFolder,
        tracksRepositories: true,
        worktreePath: "/tasks/one/app",
        taskFolder: { projectIsWorktree: false },
      },
    },
    null,
  ],
  ["a tracked folder without Git", { threadFolder: null }, "initialize"],
  [
    "a tracked repository without a remote",
    { gitStatus: localRepository, threadFolder: null },
    "publish",
  ],
] as const)("for %s offers the setup step desktop offers", (_name, input, expected) => {
  expect(repositorySetupAction({ ...offered, ...input })).toBe(expected);
});
