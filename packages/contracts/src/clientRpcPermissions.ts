import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput, GitRunStackedActionInput } from "./git.ts";
import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
} from "./auth.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.threadLeadsWrite]: AuthOrchestrationOperateScope,
  [WS_METHODS.providerAuthRemoveMethod]: AuthProvidersManageScope,
  // An MCP sign-in stores a credential for the agent, as an account sign-in does.
  [WS_METHODS.providerMcpSignInStart]: AuthProvidersManageScope,
  [WS_METHODS.providerMcpSignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  // Restarts the server, as an update does.
  [WS_METHODS.serverReclaimDatabaseSpace]: AuthEnvironmentMaintainScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckSecretSource]: AuthSettingsWriteScope,
  // Listing models spends the stored API key, so only those who can choose a model may.
  [WS_METHODS.serverListTextGeneratorModels]: AuthSettingsWriteScope,
  [WS_METHODS.serverRefreshProviders]: AuthOrchestrationReadScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesCreate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesComment]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesSetState]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesReact]: AuthSourceControlWriteScope,
  [WS_METHODS.issueQueuesStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.issueQueuesAct]: AuthOrchestrationOperateScope,
  // A tracker credential and a project's binding are settings, saved under the same grant.
  [WS_METHODS.issueTrackersConnect]: AuthSettingsWriteScope,
  [WS_METHODS.issueTrackersBindProject]: AuthSettingsWriteScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  // A preview also records whether the last review is out of date.
  [WS_METHODS.implementationReviewPreview]: AuthOrchestrationOperateScope,
  [WS_METHODS.implementationReviewStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.implementationReviewStop]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsWriteFile]: AuthFilesystemWriteScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlStar]: AuthSourceControlWriteScope,
  // Signing in replaces the server's GitHub credential, as saving a token in Settings does.
  [WS_METHODS.sourceControlSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInWait]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInCancel]: AuthSettingsWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.workspaceAddTaskFolderRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  [WS_METHODS.botsTestConnector]: AuthProvidersManageScope,
  [WS_METHODS.morningReview]: AuthProvidersManageScope,
  [WS_METHODS.morningDecision]: AuthProvidersManageScope,
  [WS_METHODS.watchProject]: AuthProvidersManageScope,
  [WS_METHODS.watchProjectAction]: AuthProvidersManageScope,
  [WS_METHODS.repairFeed]: AuthProvidersManageScope,
  [WS_METHODS.repairAction]: AuthProvidersManageScope,
  [WS_METHODS.learnedCheckFeed]: AuthProvidersManageScope,
  [WS_METHODS.learnedCheckAction]: AuthProvidersManageScope,
  [WS_METHODS.privateFixAction]: AuthProvidersManageScope,
  [WS_METHODS.privateFixFeed]: AuthProvidersManageScope,
  [WS_METHODS.privateFixWork]: AuthProvidersManageScope,
  [WS_METHODS.privateFixTry]: AuthProvidersManageScope,
  [WS_METHODS.botsWeekday]: AuthProvidersManageScope,
  [WS_METHODS.botsWeekdayChange]: AuthProvidersManageScope,
  [WS_METHODS.botsBriefAccess]: AuthProvidersManageScope,
  [WS_METHODS.botsBriefApps]: AuthProvidersManageScope,
  [WS_METHODS.botsBriefDraft]: AuthProvidersManageScope,
  [WS_METHODS.botsBriefGoogle]: AuthProvidersManageScope,
  [WS_METHODS.botsBrief]: AuthOrchestrationReadScope,
  [WS_METHODS.botsWrite]: AuthProvidersManageScope,
  [WS_METHODS.botsTeamFeed]: AuthProvidersManageScope,
  [WS_METHODS.botsTeamPreview]: AuthProvidersManageScope,
  [WS_METHODS.botsTeamAction]: AuthProvidersManageScope,
  [WS_METHODS.botsTeamQuestions]: AuthProvidersManageScope,
  [WS_METHODS.botsTeamQuestion]: AuthProvidersManageScope,
  [WS_METHODS.botsSideFeed]: AuthProvidersManageScope,
  [WS_METHODS.botsSideCheck]: AuthProvidersManageScope,
  [WS_METHODS.botsResumeAssignment]: AuthProvidersManageScope,
  [WS_METHODS.botsSidePost]: AuthProvidersManageScope,
  [WS_METHODS.botsSideShare]: AuthProvidersManageScope,
  [WS_METHODS.botsSession]: AuthProvidersManageScope,
  [WS_METHODS.workflowBatchPreview]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowBatchStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowBatchRetry]: AuthOrchestrationOperateScope,
  [WS_METHODS.studioStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.studioChoose]: AuthOrchestrationOperateScope,
  [WS_METHODS.studioImport]: AuthOrchestrationOperateScope,
  [WS_METHODS.studioAsk]: AuthOrchestrationOperateScope,
  [WS_METHODS.studioWrite]: AuthOrchestrationOperateScope,
  // Activation starts agent runs with nobody watching, as a scheduled task does.
  [WS_METHODS.studioAutomationActivate]: AuthOrchestrationOperateScope,
  [WS_METHODS.studioAutomationDisable]: AuthOrchestrationOperateScope,
  [WS_METHODS.studioAutomationRotateHook]: AuthOrchestrationOperateScope,
  // An answer, a resume and a cancel each decide what a run's agents do next.
  [WS_METHODS.workflowsAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsResume]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsCancel]: AuthOrchestrationOperateScope,
  // The server runs this file: saving it is running code there, as a terminal does.
  [WS_METHODS.workflowsSaveDefinition]: AuthTerminalOperateScope,
  [WS_METHODS.workflowsDeleteDefinition]: AuthTerminalOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
  // A guest link hands thread access to someone outside, like a pairing link.
  [WS_METHODS.guestShareCreate]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksLink]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksUnlink]: AuthAccessWriteScope,
  // A link lets every agent here reach the other environment: Settings' bar.
  [WS_METHODS.peerLinksAnswerRequest]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairClient]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairLink]: AuthAccessWriteScope,
  // Send stores and sends a report from a thread's turn: the bar of running that thread.
  [WS_METHODS.agentFeedbackAnswerRequest]: AuthOrchestrationOperateScope,
  [WS_METHODS.reviewCommentsSetResolved]: AuthOrchestrationOperateScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);
const decodeStackedAction = Schema.decodeUnknownSync(GitRunStackedActionInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (
    method === WS_METHODS.watchProject ||
    method === WS_METHODS.watchProjectAction ||
    method === WS_METHODS.botsTeamFeed ||
    method === WS_METHODS.botsTeamPreview ||
    method === WS_METHODS.botsTeamQuestions ||
    method === WS_METHODS.botsTeamQuestion ||
    method === WS_METHODS.botsTeamAction
  ) {
    return [
      AuthProvidersManageScope,
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
      AuthFilesystemReadScope,
    ];
  }
  if (
    method === WS_METHODS.morningDecision ||
    method === WS_METHODS.morningReview ||
    method === WS_METHODS.repairFeed ||
    method === WS_METHODS.repairAction ||
    method === WS_METHODS.learnedCheckFeed ||
    method === WS_METHODS.learnedCheckAction ||
    method === WS_METHODS.privateFixAction ||
    method === WS_METHODS.privateFixFeed ||
    method === WS_METHODS.privateFixWork ||
    method === WS_METHODS.privateFixTry
  ) {
    return [
      AuthProvidersManageScope,
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
      AuthFilesystemReadScope,
      AuthFilesystemWriteScope,
      AuthSourceControlWriteScope,
      AuthPreviewOperateScope,
    ];
  }
  if (method === WS_METHODS.botsSideCheck || method === WS_METHODS.botsResumeAssignment) {
    return [
      AuthProvidersManageScope,
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
      AuthFilesystemReadScope,
      AuthFilesystemWriteScope,
      AuthSourceControlWriteScope,
    ];
  }
  if (
    method === WS_METHODS.botsSideFeed ||
    method === WS_METHODS.botsSidePost ||
    method === WS_METHODS.botsSideShare ||
    method === WS_METHODS.botsSession ||
    method === WS_METHODS.botsWeekday ||
    method === WS_METHODS.botsWeekdayChange ||
    method === WS_METHODS.botsBriefAccess ||
    method === WS_METHODS.botsBriefApps ||
    method === WS_METHODS.botsBriefDraft ||
    method === WS_METHODS.botsBriefGoogle
  ) {
    return [AuthProvidersManageScope, AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.botsBrief) {
    return [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.threadLeadsWrite)
    return [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.gitRunStackedAction && input !== undefined) {
    const payload = decodeStackedAction(input);
    if (
      payload.threadId !== undefined &&
      (payload.action === "create_pr" || payload.action === "commit_push_pr")
    )
      return [AuthSourceControlWriteScope, AuthOrchestrationReadScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
