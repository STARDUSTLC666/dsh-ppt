import type { ToolDefinition } from './tools.js';
interface State {
    active: boolean;
    pending: string[];
}
type SessionEvent = {
    type: 'user/message';
    data: {
        source: {
            kind: string;
            name?: string;
        };
    };
} | {
    type: 'tool/call';
    data: {
        name: string;
        arguments: string;
        callId: string;
    };
} | {
    type: 'tool/result';
    data: {
        message: {
            toolCallId: string;
            isError?: boolean;
        };
    };
} | {
    type: 'tool/ptc-dispatch';
    data: {
        name: string;
        arguments: unknown;
        isError: boolean;
    };
} | {
    type: 'step/start' | 'step/end';
};
/** Fold committed session events, not tool declarations (older releases advertised PPT to every chat). */
export declare function pptActivation(pptTools: ReadonlySet<string>): {
    init: () => State;
    apply(state: State, event: SessionEvent): State;
};
interface Session {
    snapshotEvents(): readonly SessionEvent[];
}
interface Agent {
    session: Session;
    ctx: {
        tools: {
            register(tool: ToolDefinition): () => void;
        };
    };
}
export interface PptAgentRegistry {
    list(): Agent[];
}
interface AgentScope {
    agents: PptAgentRegistry;
    on(event: 'agent/created' | 'agent/disposed', fn: (event: {
        agent: Agent;
    }) => void): () => void;
    on(event: 'session/event', fn: (session: Session, event: SessionEvent) => void): () => void;
}
/** Register in the owning agent only. No global declaration exists for a host to expose. */
export declare function registerSessionTools(scope: AgentScope, tools: ToolDefinition[]): () => void;
export {};
