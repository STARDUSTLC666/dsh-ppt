import { z } from 'zod';
declare const stateSchema: z.ZodObject<{
    active: z.ZodBoolean;
    pending: z.ZodArray<z.ZodString>;
}, z.core.$strip>;
type State = z.infer<typeof stateSchema>;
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
    key: string;
    stateVersion: number;
    stateSchema: z.ZodObject<{
        active: z.ZodBoolean;
        pending: z.ZodArray<z.ZodString>;
    }, z.core.$strip>;
    init: () => {
        active: boolean;
        pending: string[];
    };
    apply(state: State, event: SessionEvent): State;
};
export interface PptSessionProjections {
    register(def: ReturnType<typeof pptActivation>): Promise<{
        stateOf(session: object): State;
    }>;
}
export {};
