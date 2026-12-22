import { createAgentSettingsChangeAtoms } from "@t3tools/client-runtime/state/agentSettingsChanges";

import { connectionAtomRuntime } from "../connection/runtime";

export const agentSettingsChangeEnvironment = createAgentSettingsChangeAtoms(connectionAtomRuntime);
